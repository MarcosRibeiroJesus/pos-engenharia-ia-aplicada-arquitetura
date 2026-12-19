"""Grafo das decisões do dono e delegadas (D-103), a partir do `HISTORICO.md` da memória compartilhada.

O `DECISOES.md` fica curto, como índice sempre no contexto (teto de 8 KB, D-079 e D-104); o porquê de cada
decisão vem daqui, sob demanda, pelas tools `buscar_decisoes` e `obter_decisao` do servidor `pos-grafo`.

Modelo (property graph, em memória; o HISTORICO é público, então nada vai para `.neo4j-data/`):
- `(:Decisao {id, data, titulo, fonte, texto, aplicado_em})`: uma por id do cabeçalho
  (`### 2026-12-14 · D-102 · título · fonte: Marcos`); "D-089 a D-091" vira três nós com o mesmo texto;
  ids de pergunta (`D02-P6`) também viram nós.
- `(:Decisao)-[:SUBSTITUI]->(:Decisao)`: "substitui a D-042". A substituída sai de "em vigor".
- `(:Decisao)-[:ATUALIZA]->(:Decisao)`: "atualiza a D-041" ou "substitui a parte X da D-065".
- `(:Decisao)-[:CITA]->(:Decisao)`: qualquer outra menção a um id.
- `(:Decisao)-[:APLICADA_EM]->(:Arquivo {caminho})`: caminhos entre crases na linha `**Aplicado em:**`.
- `(:Decisao)-[:AFETA]->(:Projeto {chave})` e `-[:AFETA]->(:Disciplina {codigo})`: chave de projeto do
  `harness/estado.json` ou código `D01`..`D09` citado no texto.
"""

from __future__ import annotations

import json
import pathlib
import re
import subprocess
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any

RAIZ = pathlib.Path(__file__).resolve().parents[2]
RAMO = "origin/memoria-compartilhada"

CABECALHO = re.compile(r"^### (\d{4}-\d{2}-\d{2}) · (.+?) · (.+?) · fonte: (.+?)\s*$")
ID_D = re.compile(r"\bD-(\d{3})\b")
INTERVALO = re.compile(r"\bD-(\d{3}) a D-(\d{3})\b")
ID_PERGUNTA = re.compile(r"\b(D\d{2}-P\d+)\b")
SUBSTITUI = re.compile(r"\bsubstitui(?:\s+a)?\s+D-(\d{3})\b", re.I)
SUBSTITUI_PARTE = re.compile(r"\bsubstitui\b[^.;\n]{0,80}?\bda\s+D-(\d{3})\b", re.I)
ATUALIZA = re.compile(r"\batualiza(?:\s+a)?\s+D-(\d{3})\b", re.I)
APLICADO = re.compile(r"\*\*Aplicado em:\*\*(.*)", re.S)
CRASE = re.compile(r"`([^`\n]+)`")
DISCIPLINA = re.compile(r"\b(D0\d)\b")


def _norm(texto: str) -> str:
    sem_acento = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode()
    return sem_acento.lower()


def _did(n: str) -> str:
    return f"D-{n}"


def _parece_arquivo(t: str) -> bool:
    t = t.split(" ")[0].rstrip(",.;:")
    return ("/" in t or re.search(r"\.(md|py|json|ya?ml|tf|hcl|sh|cjs|js|ts|html)$", t) is not None) \
        and "://" not in t


@dataclass
class Decisao:
    id: str
    data: str
    titulo: str
    fonte: str
    texto: str
    aplicado_em: list[str] = field(default_factory=list)
    substitui: set[str] = field(default_factory=set)
    atualiza: set[str] = field(default_factory=set)
    cita: set[str] = field(default_factory=set)
    afeta: set[str] = field(default_factory=set)


class GrafoDecisoes:
    """Índice em memória das decisões, com as arestas nos dois sentidos."""

    def __init__(self, historico: str, projetos: list[str] | None = None) -> None:
        self.decisoes: dict[str, Decisao] = {}
        self.projetos = sorted(projetos or [], key=len, reverse=True)
        self._montar(historico)
        self.substituida_por: dict[str, set[str]] = {}
        self.atualizada_por: dict[str, set[str]] = {}
        for d in self.decisoes.values():
            for alvo in d.substitui:
                self.substituida_por.setdefault(alvo, set()).add(d.id)
            for alvo in d.atualiza:
                self.atualizada_por.setdefault(alvo, set()).add(d.id)

    # ---- montagem -------------------------------------------------------------------------
    @staticmethod
    def _ids_do_cabecalho(parte: str) -> list[str]:
        ids: list[str] = []
        for a, b in INTERVALO.findall(parte):
            ids += [_did(f"{n:03d}") for n in range(int(a), int(b) + 1)]
        ids += [_did(n) for n in ID_D.findall(parte)]
        ids += ID_PERGUNTA.findall(parte)
        return list(dict.fromkeys(ids))

    def _montar(self, historico: str) -> None:
        blocos = re.split(r"^(?=### \d{4}-\d{2}-\d{2} · )", historico, flags=re.M)
        for bloco in blocos:
            linhas = bloco.strip().splitlines()
            if not linhas:
                continue
            cab = CABECALHO.match(linhas[0])
            if not cab:
                continue
            data, parte_id, titulo, fonte = cab.groups()
            corpo = "\n".join(linhas[1:]).strip()
            ids = self._ids_do_cabecalho(parte_id)
            if not ids:
                continue
            m = APLICADO.search(corpo)
            aplicado = [c.split(" ")[0].rstrip(",.;:") for c in CRASE.findall(m.group(1))
                        if _parece_arquivo(c)] if m else []
            substitui = {_did(n) for n in SUBSTITUI.findall(corpo)}
            atualiza = {_did(n) for n in ATUALIZA.findall(corpo)} | (
                {_did(n) for n in SUBSTITUI_PARTE.findall(corpo)} - substitui)
            texto_total = f"{titulo}\n{corpo}"
            afeta = {f"disciplina:{c}" for c in DISCIPLINA.findall(texto_total)}
            afeta |= {f"projeto:{p}" for p in self.projetos if p in texto_total}
            mencoes = {_did(n) for n in ID_D.findall(corpo)} | set(ID_PERGUNTA.findall(corpo))
            for did in ids:
                if did in self.decisoes:  # mesmo id repetido no histórico: fica o mais novo (topo)
                    continue
                self.decisoes[did] = Decisao(
                    id=did, data=data, titulo=titulo.strip(), fonte=fonte.strip(), texto=corpo,
                    aplicado_em=list(dict.fromkeys(aplicado)),
                    substitui=substitui - {did}, atualiza=atualiza - {did},
                    cita=mencoes - substitui - atualiza - set(ids), afeta=afeta,
                )

    # ---- consultas ------------------------------------------------------------------------
    def em_vigor(self, did: str) -> bool:
        return not self.substituida_por.get(did)

    def _resumo(self, d: Decisao, tamanho: int = 400) -> dict[str, Any]:
        texto = re.sub(r"\s+", " ", APLICADO.sub("", d.texto)).strip()
        return {
            "id": d.id, "data": d.data, "titulo": d.titulo, "fonte": d.fonte,
            "em_vigor": self.em_vigor(d.id),
            "resumo": texto[:tamanho] + ("…" if len(texto) > tamanho else ""),
            "aplicado_em": d.aplicado_em,
            "substitui": sorted(d.substitui), "atualiza": sorted(d.atualiza),
            "substituida_por": sorted(self.substituida_por.get(d.id, ())),
            "atualizada_por": sorted(self.atualizada_por.get(d.id, ())),
            "afeta": sorted(d.afeta),
        }

    def buscar(self, termo: str | None = None, arquivo: str | None = None, projeto: str | None = None,
               incluir_substituidas: bool = False, limite: int = 10) -> list[dict[str, Any]]:
        tokens = [t for t in re.findall(r"[a-z0-9_./-]+", _norm(termo or "")) if len(t) > 1]
        arq = (arquivo or "").strip().lstrip("./")
        proj = (projeto or "").strip()
        achados: list[tuple[float, str, Decisao]] = []
        for d in self.decisoes.values():
            if not incluir_substituidas and not self.em_vigor(d.id):
                continue
            if arq and not any(arq == a or arq in a or a in arq for a in d.aplicado_em if a):
                if arq not in d.texto:
                    continue
            if proj:
                alvo = proj.upper() if re.fullmatch(r"(?i)d0\d", proj) else proj
                if f"disciplina:{alvo}" not in d.afeta and f"projeto:{proj}" not in d.afeta:
                    continue
            score = 1.0
            if tokens:
                titulo, corpo = _norm(d.titulo), _norm(d.texto)
                score = sum(3 * titulo.count(t) + corpo.count(t) for t in tokens)
                if _norm(d.id) in tokens:
                    score += 100
                if score == 0:
                    continue
            achados.append((score, d.data + d.id, d))
        achados.sort(key=lambda x: (x[0], x[1]), reverse=True)
        return [self._resumo(d) for _, _, d in achados[:limite]]

    def obter(self, did: str) -> dict[str, Any] | None:
        d = self.decisoes.get(did.strip().upper())
        if d is None:
            return None
        res = self._resumo(d, tamanho=10_000)
        res["texto"] = d.texto
        res["cita"] = sorted(d.cita)
        res["citada_por"] = sorted(o.id for o in self.decisoes.values() if d.id in o.cita)
        # cadeia até a decisão em vigor (D-042 -> D-063 -> ...)
        cadeia, atual, vistos = [], d.id, {d.id}
        while self.substituida_por.get(atual):
            atual = sorted(self.substituida_por[atual])[-1]
            if atual in vistos:
                break
            vistos.add(atual)
            cadeia.append(atual)
        res["cadeia_ate_em_vigor"] = cadeia
        return res


INTERVALO_FETCH_S = 60  # no máximo um fetch por minuto: a consulta tem de ser rápida
_ultimo_fetch = [0.0]


def ler_historico(raiz: pathlib.Path = RAIZ, agora=time.monotonic) -> str:
    """Lê o HISTORICO.md do branch da memória. Busca o topo no máximo uma vez por minuto; sem rede, usa o
    último buscado (o hook da memória já avisa a sessão quando há decisão nova)."""
    if agora() - _ultimo_fetch[0] >= INTERVALO_FETCH_S:
        _ultimo_fetch[0] = agora()
        try:
            subprocess.run(["git", "fetch", "-q", "origin", "memoria-compartilhada"], cwd=raiz,
                           capture_output=True, timeout=20)
        except subprocess.TimeoutExpired:
            pass  # segue com o último topo buscado
    r = subprocess.run(["git", "show", f"{RAMO}:HISTORICO.md"], cwd=raiz, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or "HISTORICO.md indisponível")
    return r.stdout


def chaves_de_projeto(raiz: pathlib.Path = RAIZ) -> list[str]:
    try:
        projetos = json.loads((raiz / "harness" / "estado.json").read_text(encoding="utf-8"))["projetos"]
        return [p["chave"] for p in projetos if isinstance(p, dict) and p.get("chave")]
    except (OSError, ValueError, KeyError, TypeError):
        return []


class ServicoDecisoes:
    """Fachada usada pelo servidor MCP: recarrega o grafo quando o topo da memória muda."""

    def __init__(self, leitor=ler_historico, projetos=chaves_de_projeto) -> None:
        self._leitor, self._projetos = leitor, projetos
        self._texto: str | None = None
        self._grafo: GrafoDecisoes | None = None

    def grafo(self) -> GrafoDecisoes:
        texto = self._leitor()
        if self._grafo is None or texto != self._texto:
            self._texto, self._grafo = texto, GrafoDecisoes(texto, self._projetos())
        return self._grafo

    @staticmethod
    def _erro(categoria: str, mensagem: str, retentavel: bool) -> dict[str, Any]:
        # Contrato D-112: o tipo diz ao agente o que fazer; só o transitório se retenta.
        # Tipo literal em cada caso, para o gate estático do contrato (harness/erros_ferramenta.py) conferir.
        if retentavel:
            return {"isError": True, "tipo": "transitorio", "categoria": categoria, "retentavel": True,
                    "mensagem": mensagem}
        if categoria == "nao_encontrada":
            return {"isError": True, "tipo": "negocio", "categoria": categoria, "retentavel": False,
                    "mensagem": mensagem}
        return {"isError": True, "tipo": "validacao", "categoria": categoria, "retentavel": False,
                "mensagem": mensagem}

    def buscar_decisoes(self, termo=None, arquivo=None, projeto=None, incluir_substituidas=False,
                        limite=10) -> dict[str, Any]:
        if not any((termo, arquivo, projeto)):
            return self._erro("parametro_obrigatorio_ausente",
                              "Informe pelo menos um de `termo`, `arquivo` ou `projeto`.", False)
        if not 1 <= limite <= 25:
            return self._erro("parametro_invalido", "O parâmetro `limite` deve estar entre 1 e 25.", False)
        try:
            g = self.grafo()
        except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
            return self._erro("memoria_indisponivel", f"Não consegui ler a memória compartilhada: {e}. Tente de novo em alguns segundos.", True)
        res = g.buscar(termo, arquivo, projeto, bool(incluir_substituidas), limite)
        return {"isError": False, "total": len(res), "decisoes": res,
                "fonte": f"{RAMO}:HISTORICO.md"}

    def obter_decisao(self, id_decisao: str) -> dict[str, Any]:
        if not isinstance(id_decisao, str) or not (ID_D.fullmatch(id_decisao.strip().upper())
                                                   or ID_PERGUNTA.fullmatch(id_decisao.strip().upper())):
            return self._erro("parametro_invalido", "O `id` deve ser como `D-042` ou `D02-P6`.", False)
        try:
            g = self.grafo()
        except (RuntimeError, OSError, subprocess.TimeoutExpired) as e:
            return self._erro("memoria_indisponivel", f"Não consegui ler a memória compartilhada: {e}. Tente de novo em alguns segundos.", True)
        d = g.obter(id_decisao)
        if d is None:
            return self._erro("nao_encontrada", f"Decisão {id_decisao} não encontrada no histórico; use `buscar_decisoes` com um termo para achar o id.", False)
        return {"isError": False, "decisao": d, "fonte": f"{RAMO}:HISTORICO.md"}
