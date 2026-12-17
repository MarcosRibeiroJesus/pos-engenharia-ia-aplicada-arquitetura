"""Contrato de erro das ferramentas (MCP e tool_use) do repositório (D-112).

Três distinções que o agente precisa conseguir fazer pelo resultado de uma ferramenta:
  1. Falha de acesso é erro (`isError: true`) e pede decisão de retentativa. Consulta que deu certo
     sem nada encontrado NÃO é erro: devolve sucesso com lista vazia.
  2. Retentar só o transitório (timeout, indisponível, limite de taxa). Erro de validação se corrige
     antes de tentar de novo. Erro de negócio ou de permissão não se retenta.
  3. A mensagem diz o que corrigir ("`data` deve estar no formato AAAA-MM-DD"), nunca só
     "a operação falhou".
Na Messages API o campo é `is_error` (no `tool_result`); no MCP, `isError`.

Todo erro devolve `isError`, `tipo` (um de TIPOS), `categoria` (o motivo específico),
`retentavel` (verdadeiro só no transitório) e `mensagem`.

O teste `harness/testes/test_erros_de_ferramenta.py` lê o código (AST) de `scripts/` e `harness/`
e reprova dicionário de erro fora do contrato.
"""
from __future__ import annotations

import ast
import json
import re
from pathlib import Path

TIPOS = {"transitorio": True, "validacao": False, "negocio": False, "permissao": False}
GENERICAS = re.compile(r"^\s*(erro|error|falhou|failed|operation failed|a operação falhou|erro interno|"
                       r"internal error|algo deu errado|something went wrong)\W*$", re.I)
ORIENTA = re.compile(r"`|\bdev(e|em)\b|esperad|formato|informe|use |permitid|tente|aguarde|não encontrad", re.I)
CAMPOS = ("isError", "tipo", "categoria", "retentavel", "mensagem")


def problemas(erro: dict) -> list[str]:
    """Problemas de um erro em relação ao contrato. Lista vazia: erro bem formado."""
    if erro.get("isError") is not True:
        return []
    saida = [f"falta `{c}`" for c in CAMPOS if c not in erro]
    tipo = erro.get("tipo")
    if "tipo" in erro and tipo not in TIPOS:
        saida.append(f"`tipo` {tipo!r} fora de {sorted(TIPOS)}")
    elif tipo in TIPOS and "retentavel" in erro and erro["retentavel"] is not TIPOS[tipo]:
        saida.append(f"`retentavel` deve ser {TIPOS[tipo]} para o tipo {tipo}")
    msg = erro.get("mensagem")
    if isinstance(msg, str):
        if GENERICAS.match(msg) or len(msg.strip()) < 20:
            saida.append("mensagem genérica: diga o que corrigir ou o que aconteceu")
        elif tipo == "validacao" and not ORIENTA.search(msg):
            saida.append("erro de validação sem dizer o valor ou formato esperado")
    return saida


def _valor(no: ast.AST):
    if isinstance(no, ast.Constant):
        return no.value
    if isinstance(no, ast.JoinedStr):
        return "".join(v.value if isinstance(v, ast.Constant) else "{x}" for v in no.values)
    if isinstance(no, ast.BinOp) and isinstance(no.op, ast.Add):
        a, b = _valor(no.left), _valor(no.right)
        return a + b if isinstance(a, str) and isinstance(b, str) else None
    return ...  # valor calculado: presente, mas desconhecido


def erros_no_codigo(arquivos: list[Path]) -> list[str]:
    """Dicionários literais com `"isError": True` fora do contrato, como `arquivo:linha: problema`."""
    saida = []
    for arq in arquivos:
        for no in ast.walk(ast.parse(arq.read_text(encoding="utf-8"))):
            if not isinstance(no, ast.Dict):
                continue
            chaves = [k.value if isinstance(k, ast.Constant) else None for k in no.keys]
            if "isError" not in chaves or _valor(no.values[chaves.index("isError")]) is not True:
                continue
            erro = {k: _valor(v) for k, v in zip(chaves, no.values) if k}
            erro = {k: v for k, v in erro.items() if v is not ...} | {k: "x" * 30 for k, v in erro.items() if v is ...}
            for p in problemas(erro):
                saida.append(f"{arq}:{no.lineno}: {p}")
    return saida


# ---------------------------------------------------------------------------------------------
# Observabilidade (D-112): o que aconteceu com os erros de ferramenta nas sessões reais.
# O hook `.claude/hooks/registrar_uso.py` chama `observar` a cada resposta e grava o resultado em
# `harness/uso/<sessao>.json` (campo `erros_ferramenta`); `relatorio` soma todas as sessões.
# ---------------------------------------------------------------------------------------------

def _texto(conteudo) -> str:
    if isinstance(conteudo, str):
        return conteudo
    if isinstance(conteudo, list):
        return "\n".join(b.get("text", "") for b in conteudo if isinstance(b, dict))
    return ""


TOOLS_NATIVAS = frozenset({
    "Agent", "Task", "Bash", "BashOutput", "KillShell", "Edit", "MultiEdit", "Write", "Read", "Glob", "Grep",
    "NotebookEdit", "WebFetch", "WebSearch", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskGet", "TaskList",
    "TaskStop", "Skill", "ToolSearch", "AskUserQuestion", "ExitPlanMode", "EnterPlanMode", "SendMessage",
    "ListMcpResourcesTool", "ReadMcpResourceTool", "Monitor", "SlashCommand",
})


def _servidores_do_repo() -> set[str]:
    try:
        cfg = json.loads((Path(__file__).resolve().parent.parent / ".mcp.json").read_text(encoding="utf-8"))
        return {str(k) for k in (cfg.get("mcpServers") or {})}
    except (OSError, ValueError, AttributeError):
        return set()


def nome_publico(nome: str, servidores: set[str]) -> str:
    """Nome que pode ir para o registro público, só de uma lista fechada: a tool nativa conhecida,
    `mcp__<servidor>` para servidor declarado no `.mcp.json` do repositório (sem o nome da tool),
    `mcp__externo` para os demais servidores e `invalida` para o resto. O nome vem do modelo e pode
    carregar dados (segredo, caminho), então nada fora da lista é copiado."""
    if nome in TOOLS_NATIVAS:
        return nome
    if nome.startswith("mcp__"):
        servidor = nome[5:].split("__", 1)[0]
        return f"mcp__{servidor}" if servidor in servidores and "__" in nome[5:] else "mcp__externo"
    return "invalida"


NEGADO = re.compile(r"permission (was )?denied|permissão negada|not allowed|requires approval|denied by", re.I)


def classificar(nome: str, conteudo) -> str:
    """Tipo do erro: o `tipo` do contrato quando o resultado é JSON; senão `nativa` (tool do agente)
    ou `sem_contrato` (tool nossa ou MCP que devolveu erro fora do contrato)."""
    txt = _texto(conteudo).strip()
    try:
        dados = json.loads(txt) if txt.startswith("{") else None
    except ValueError:
        dados = None
    if isinstance(dados, dict) and dados.get("tipo") in TIPOS:
        return dados["tipo"]
    if NEGADO.search(txt):
        return "permissao"  # negação de permissão do próprio agente: repetir a mesma chamada é indevido
    return "sem_contrato" if nome.startswith("mcp__") else "nativa"


def observar(arquivos: list[Path]) -> dict:
    """Conta os `tool_result` com `is_error` dos transcripts (principal e subagentes).

    `retentativas_indevidas`: depois de um erro de validação, negócio ou permissão, a chamada
    seguinte repetiu a mesma tool com a mesma entrada, que é o que a regra 2 proíbe."""
    total, por_tipo, por_tool, indevidas, chamadas = 0, {}, {}, 0, 0
    servidores = _servidores_do_repo()
    for arq in arquivos:
        usos: dict = {}
        ultimo_erro = None  # (nome, entrada, tipo)
        vistos: set = set()
        for linha in arq.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                ev = json.loads(linha)
            except ValueError:
                continue
            conteudo = (ev.get("message") or {}).get("content")
            if not isinstance(conteudo, list):
                continue
            for b in conteudo:
                if not isinstance(b, dict):
                    continue
                if b.get("type") == "tool_use" and b.get("id") not in usos:
                    entrada = json.dumps(b.get("input"), sort_keys=True, ensure_ascii=False)
                    usos[b.get("id")] = (str(b.get("name")), entrada)
                    chamadas += 1
                    if ultimo_erro and ultimo_erro[:2] == usos[b.get("id")] and not TIPOS.get(ultimo_erro[2], True):
                        indevidas += 1
                    ultimo_erro = None
                elif b.get("type") == "tool_result" and b.get("tool_use_id") not in vistos:
                    vistos.add(b.get("tool_use_id"))
                    if not b.get("is_error"):
                        continue
                    nome, entrada = usos.get(b.get("tool_use_id"), ("desconhecida", ""))
                    tipo = classificar(nome, b.get("content"))
                    total += 1
                    por_tipo[tipo] = por_tipo.get(tipo, 0) + 1
                    publico = nome_publico(nome, servidores)
                    por_tool[publico] = por_tool.get(publico, 0) + 1
                    ultimo_erro = (nome, entrada, tipo)
    return {"chamadas": chamadas, "erros": total, "por_tipo": por_tipo,
            "por_tool": dict(sorted(por_tool.items(), key=lambda x: -x[1])[:10]),
            "retentativas_indevidas": indevidas}


def somar(registros: list[dict]) -> dict:
    out = {"sessoes": 0, "chamadas": 0, "erros": 0, "por_tipo": {}, "por_tool": {}, "retentativas_indevidas": 0}
    for r in registros:
        e = r.get("erros_ferramenta")
        if not isinstance(e, dict):
            continue
        out["sessoes"] += 1
        for k in ("chamadas", "erros", "retentativas_indevidas"):
            out[k] += int(e.get(k) or 0)
        for grupo in ("por_tipo", "por_tool"):
            for k, v in (e.get(grupo) or {}).items():
                out[grupo][k] = out[grupo].get(k, 0) + int(v)
    out["por_tool"] = dict(sorted(out["por_tool"].items(), key=lambda x: -x[1])[:10])
    return out


def ler_registros(pasta: Path) -> list[dict]:
    regs = []
    for p in sorted(pasta.glob("*.json")):
        try:
            regs.append(json.loads(p.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
    return regs


def main(argv: list[str] | None = None) -> int:
    import argparse
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    rel = sub.add_parser("relatorio", help="soma os erros de ferramenta registrados em harness/uso/")
    rel.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    r = somar(ler_registros(Path(__file__).resolve().parent / "uso"))
    if a.json:
        print(json.dumps(r, ensure_ascii=False, indent=2))
        return 0
    taxa = f"{100 * r['erros'] / r['chamadas']:.1f}%" if r["chamadas"] else "sem dados"
    print(f"Sessões com registro: {r['sessoes']} · chamadas de ferramenta: {r['chamadas']} · erros: {r['erros']} ({taxa})")
    print("Por tipo: " + (", ".join(f"{k} {v}" for k, v in sorted(r["por_tipo"].items(), key=lambda x: -x[1])) or "nenhum"))
    print("Tools com mais erros: " + (", ".join(f"{k} {v}" for k, v in r["por_tool"].items()) or "nenhuma"))
    print(f"Retentativas indevidas (mesma chamada depois de erro não transitório): {r['retentativas_indevidas']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
