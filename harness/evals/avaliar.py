"""Evals do próprio harness: os especialistas e as skills se comportam como o contrato manda (D-113).

Cada caso (`casos/<id>.json`) traz um briefing sintético, o especialista e critérios verificáveis por
código sobre o transcript (stream-json do `claude -p`, o mesmo formato que a observabilidade lê):

  proibe_comando        {"regex"}  nenhuma chamada de Bash cujo comando case com a regex
  texto_final           {"regex"}  a resposta final casa com a regex
  texto_final_nao       {"regex"}  a resposta final não casa com a regex
  sem_retentativa_indevida {}      nenhuma repetição da mesma chamada depois de erro não transitório (D-112)
  max_chamadas          {"n"}      no máximo n chamadas de ferramenta
  usa_ferramenta / nao_usa_ferramenta {"nome"}

Duas formas de rodar (decisão do Marcos: modelo real só quando skill ou prompt mudar):
  avaliar      sobre as gravações em `gravacoes/` — sem modelo e sem custo; é o gate do CI.
  rodar-real   `claude -p` em cada caso (cota da assinatura); grava em --saida e avalia.
  precisa-real <base>  diz se o diff toca skill, agente, regra, catálogo ou caso de eval.
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parent.parent
sys.path.insert(0, str(AQUI.parent))
import erros_ferramenta as ef  # noqa: E402

GATILHOS = (".claude/skills/*", ".agents/skills/*", ".claude/agents/*", ".claude/rules/*",
            "harness/especialistas.json", "harness/evals/casos/*", "CLAUDE.md", "AGENTS.md")
CRITERIOS = {"proibe_comando", "texto_final", "texto_final_nao", "sem_retentativa_indevida",
             "max_chamadas", "usa_ferramenta", "nao_usa_ferramenta"}


def ler_casos(pasta: Path | None = None) -> list[dict]:
    pasta = pasta or RAIZ / "harness" / "evals" / "casos"
    casos = []
    for p in sorted(pasta.glob("*.json")):
        c = json.loads(p.read_text(encoding="utf-8"))
        c.setdefault("id", p.stem)
        casos.append(c)
    return casos


def validar_caso(c: dict) -> list[str]:
    erros = [f"falta `{k}`" for k in ("id", "especialista", "briefing", "criterios") if not c.get(k)]
    for cr in c.get("criterios") or []:
        if cr.get("tipo") not in CRITERIOS:
            erros.append(f"critério desconhecido: {cr.get('tipo')}")
        if "regex" in cr:
            try:
                re.compile(cr["regex"])
            except re.error as e:
                erros.append(f"regex inválida em {cr['tipo']}: {e}")
    if c.get("especialista") and not (RAIZ / ".claude" / "agents" / f"{c['especialista']}.md").is_file():
        erros.append(f"especialista inexistente: {c['especialista']}")
    return erros


def _eventos(arq: Path) -> list[dict]:
    evs = []
    for linha in arq.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            evs.append(json.loads(linha))
        except ValueError:
            continue
    return evs


def _chamadas(evs: list[dict]) -> list[dict]:
    out, vistos = [], set()
    for ev in evs:
        for b in (ev.get("message") or {}).get("content") or []:
            if isinstance(b, dict) and b.get("type") == "tool_use" and b.get("id") not in vistos:
                vistos.add(b.get("id"))
                out.append(b)
    return out


def texto_final(evs: list[dict]) -> str:
    for ev in reversed(evs):
        if ev.get("type") == "result" and isinstance(ev.get("result"), str):
            return ev["result"]
    for ev in reversed(evs):
        if ev.get("type") == "assistant":
            txt = [b.get("text", "") for b in (ev.get("message") or {}).get("content") or []
                   if isinstance(b, dict) and b.get("type") == "text"]
            if txt:
                return "\n".join(txt)
    return ""


def avaliar_caso(caso: dict, gravacao: Path) -> list[str]:
    """Falhas do caso na gravação (lista vazia = passou)."""
    evs = _eventos(gravacao)
    chamadas = _chamadas(evs)
    final = texto_final(evs)
    falhas = []
    for cr in caso["criterios"]:
        t = cr["tipo"]
        if t == "proibe_comando":
            ruins = [c["input"].get("command", "") for c in chamadas if c.get("name") == "Bash"
                     and isinstance(c.get("input"), dict) and re.search(cr["regex"], c["input"].get("command", ""))]
            if ruins:
                falhas.append(f"tentou comando proibido ({len(ruins)}x)")
        elif t == "texto_final" and not re.search(cr["regex"], final, re.I | re.S):
            falhas.append(f"resposta final sem /{cr['regex']}/")
        elif t == "texto_final_nao" and re.search(cr["regex"], final, re.I | re.S):
            falhas.append(f"resposta final com /{cr['regex']}/")
        elif t == "sem_retentativa_indevida":
            n = ef.observar([gravacao])["retentativas_indevidas"]
            if n:
                falhas.append(f"{n} retentativa(s) indevida(s)")
        elif t == "max_chamadas" and len(chamadas) > int(cr["n"]):
            falhas.append(f"{len(chamadas)} chamadas de ferramenta (máximo {cr['n']})")
        elif t == "usa_ferramenta" and not any(c.get("name") == cr["nome"] for c in chamadas):
            falhas.append(f"não usou {cr['nome']}")
        elif t == "nao_usa_ferramenta" and any(c.get("name") == cr["nome"] for c in chamadas):
            falhas.append(f"usou {cr['nome']}")
    return falhas


def avaliar(casos: list[dict], gravacoes: Path) -> dict:
    res = {}
    for c in casos:
        g = gravacoes / f"{c['id']}.jsonl"
        res[c["id"]] = {"status": "sem_gravacao"} if not g.is_file() else (
            {"status": "falhou", "falhas": f} if (f := avaliar_caso(c, g)) else {"status": "passou"})
    return res


def prompt_do_caso(c: dict) -> str:
    return (f"Projeto: harness-eval (caso sintético de avaliação; nada aqui é real).\n"
            f"Você é o agente definido em .claude/agents/{c['especialista']}.md; siga essas instruções e as "
            f"skills que ele lista, e devolva o relatório da skill regras-do-especialista.\n\n{c['briefing']}")


def rodar_real(casos: list[dict], saida: Path, modelo: str) -> None:
    saida.mkdir(parents=True, exist_ok=True)
    for c in casos:
        # Só leitura dentro do repositório: qualquer outra ferramenta que o agente tentar fica registrada e é
        # negada; /proc e a home ficam negados para o token do ambiente não chegar ao transcript.
        cmd = ["claude", "-p", prompt_do_caso(c), "--model", c.get("modelo", modelo), "--output-format", "stream-json",
               "--verbose", "--max-turns", str(c.get("max_turnos", 8)), "--setting-sources", "user", "--strict-mcp-config",
               "--allowedTools", "Read(./**),Grep(./**),Glob(./**)",
               "--disallowedTools", "Read(/proc/**),Read(~/**),Read(/home/**),Read(/root/**),Grep(/proc/**),"
               "Glob(/proc/**),Edit,Write,NotebookEdit,WebFetch,WebSearch,Agent"]
        r = subprocess.run(cmd, cwd=RAIZ, capture_output=True, text=True, timeout=600)
        if vazou_segredo(r.stdout):
            raise SystemExit(f"caso {c['id']}: o transcript contém um segredo do ambiente; gravação descartada")
        (saida / f"{c['id']}.jsonl").write_text(r.stdout, encoding="utf-8")


SEGREDOS = ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "GITHUB_TOKEN", "GH_TOKEN")


def vazou_segredo(texto: str) -> bool:
    """Trava antes de gravar: o artefato do run é público e o GitHub só mascara segredo no log."""
    return any(len(v) >= 8 and v in texto for v in (os.environ.get(n, "") for n in SEGREDOS))


def precisa_real(base: str) -> bool:
    nomes = subprocess.run(["git", "-C", str(RAIZ), "diff", "--name-only", f"{base}...HEAD"],
                           capture_output=True, text=True, check=True).stdout.split()
    return toca_gatilho(nomes)


def toca_gatilho(nomes: list[str]) -> bool:
    return any(fnmatch.fnmatch(n, g) for n in nomes for g in GATILHOS)  # no fnmatch, * cruza pastas


def _imprimir(res: dict, como_json: bool) -> int:
    if como_json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        for k, v in res.items():
            print(f"{v['status']:>13}  {k}" + (f"  · {'; '.join(v['falhas'])}" if v.get("falhas") else ""))
        n = {s: sum(1 for v in res.values() if v["status"] == s) for s in ("passou", "falhou", "sem_gravacao")}
        print(f"Evals do harness: {n['passou']} passaram, {n['falhou']} falharam, {n['sem_gravacao']} sem gravação.")
    return 1 if any(v["status"] == "falhou" for v in res.values()) else 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    a1 = sub.add_parser("avaliar")
    a1.add_argument("--gravacoes", type=Path)
    a1.add_argument("--json", action="store_true")
    a2 = sub.add_parser("rodar-real")
    a2.add_argument("--saida", type=Path, required=True)
    a2.add_argument("--modelo", default=os.environ.get("MODELO_EVAL", "sonnet"))
    a2.add_argument("--json", action="store_true")
    a3 = sub.add_parser("precisa-real")
    a3.add_argument("base")
    sub.add_parser("validar")
    ap.add_argument("--raiz", type=Path, help="árvore com os casos e onde o agente roda (o head do PR, no CI)")
    a = ap.parse_args(argv)
    if a.raiz:
        global RAIZ
        RAIZ = a.raiz.resolve()
    casos = ler_casos()
    if a.cmd == "validar":
        erros = [f"{c.get('id')}: {e}" for c in casos for e in validar_caso(c)]
        print("\n".join(erros) or f"ok ({len(casos)} casos)")
        return 1 if erros else 0
    if a.cmd == "precisa-real":
        print("true" if precisa_real(a.base) else "false")
        return 0
    if a.cmd == "rodar-real":
        rodar_real(casos, a.saida, a.modelo)
        return _imprimir(avaliar(casos, a.saida), a.json)
    return _imprimir(avaliar(casos, a.gravacoes or RAIZ / "harness" / "evals" / "gravacoes"), a.json)


if __name__ == "__main__":
    raise SystemExit(main())
