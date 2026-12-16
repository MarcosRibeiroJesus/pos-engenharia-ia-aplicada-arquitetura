"""Configuração do cliente por papel: agente, modelo e conexão (D-105 a D-109).

O cliente escolhe, no início, qual agente, modelo e conexão cada papel do harness usa, em
`harness/harness.config.json`. O arquivo é versionado e não guarda segredo: a credencial fica
só no ambiente (variável ou secret do CI). Papel sem entrada usa `padrao` e o modelo padrão
documentado do papel em `harness/especialistas.json`.

Conexões (D-106):
  cli      a CLI do próprio agente, instalada e logada pelo usuário (no Claude Code, a assinatura
           dele). O harness só chama o executável; nunca toca no login.
  api-key  Agent SDK com chave de API do Console, lida de ANTHROPIC_API_KEY.
  bedrock  Agent SDK pelo Amazon Bedrock (CLAUDE_CODE_USE_BEDROCK=1 e credencial OIDC).
  vertex   Agent SDK pelo Google Vertex AI (CLAUDE_CODE_USE_VERTEX=1).
O login da assinatura do claude.ai nunca passa pelo Agent SDK: a documentação do SDK proíbe
oferecê-lo em produto de terceiros sem aprovação da Anthropic.

Uso:
  python3 harness/config_agentes.py validar
  python3 harness/config_agentes.py resolver <papel>
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
CONFIG = AQUI / "harness.config.json"
CATALOGO = AQUI / "especialistas.json"
AGENTES = AQUI / "agentes.json"

CONEXOES_SDK = {"api-key", "bedrock", "vertex"}
CONEXOES = {"cli"} | CONEXOES_SDK
MODELOS = {"opus", "sonnet", "haiku"}
MODOS_PERMISSAO = {"default", "acceptEdits", "plan", "dontAsk"}
CHAVES_PAPEL = {"agente", "modelo", "conexao", "teto_usd_execucao", "modo_permissao", "max_turnos"}
SEGREDO = re.compile(r"(key|token|secret|senha|password|credencial|credential)", re.I)
VALOR_SEGREDO = re.compile(r"^(sk-ant-|sk-|ghp_|github_pat_|AKIA|ASIA|xox[bp]-)")


def _ler(caminho: Path) -> dict:
    return json.loads(caminho.read_text(encoding="utf-8"))


def _segredos(obj, caminho: str = "") -> list[str]:
    erros = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if SEGREDO.search(k):
                erros.append(f"{caminho}{k}: campo com nome de segredo; credencial fica só no ambiente")
            erros += _segredos(v, f"{caminho}{k}.")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            erros += _segredos(v, f"{caminho}{i}.")
    elif isinstance(obj, str) and VALOR_SEGREDO.match(obj):
        erros.append(f"{caminho.rstrip('.')}: valor parece uma credencial")
    return erros


def _entrada(nome: str, e: dict, agentes: set[str]) -> list[str]:
    erros = [f"{nome}: campo desconhecido {k}" for k in sorted(set(e) - CHAVES_PAPEL)]
    agente, conexao = e.get("agente"), e.get("conexao")
    if agente is not None and agente not in agentes:
        erros.append(f"{nome}: agente {agente!r} fora de {sorted(agentes)}")
    if conexao is not None and conexao not in CONEXOES:
        erros.append(f"{nome}: conexão {conexao!r} fora de {sorted(CONEXOES)}")
    if conexao in CONEXOES_SDK and agente not in (None, "claude-code"):
        erros.append(f"{nome}: a conexão {conexao} é do Agent SDK e só vale para o agente claude-code")
    if "modelo" in e and e["modelo"] not in MODELOS:
        erros.append(f"{nome}: modelo {e['modelo']!r} fora de {sorted(MODELOS)} (use o apelido da família)")
    if "modo_permissao" in e and e["modo_permissao"] not in MODOS_PERMISSAO:
        erros.append(f"{nome}: modo_permissao {e['modo_permissao']!r} fora de {sorted(MODOS_PERMISSAO)}")
    if "max_turnos" in e and not (isinstance(e["max_turnos"], int) and 1 <= e["max_turnos"] <= 200):
        erros.append(f"{nome}: max_turnos deve ser inteiro de 1 a 200")
    if "teto_usd_execucao" in e and not (isinstance(e["teto_usd_execucao"], (int, float)) and 0 < e["teto_usd_execucao"] <= 50):
        erros.append(f"{nome}: teto_usd_execucao deve ser maior que 0 e no máximo 50")
    return erros


def validar(cfg: dict, catalogo: dict, agentes: dict) -> list[str]:
    nomes_agentes = set(agentes["agentes"])
    papeis = set(catalogo["especialistas"])
    erros = _segredos(cfg)
    padrao = cfg.get("padrao", {})
    erros += _entrada("padrao", padrao, nomes_agentes)
    if "modelo" in padrao:
        erros.append("padrao: sem modelo; o padrão de cada papel é o documentado em especialistas.json (D-107)")
    for nome, e in cfg.get("papeis", {}).items():
        if nome not in papeis:
            erros.append(f"{nome}: papel desconhecido (os papéis são os de especialistas.json)")
            continue
        erros += _entrada(nome, e, nomes_agentes)
    for nome in sorted(papeis):
        r = resolver(cfg, catalogo, nome)
        if r["conexao"] in CONEXOES_SDK and "teto_usd_execucao" not in r:
            erros.append(f"{nome}: conexão {r['conexao']} cobra por uso e precisa de teto_usd_execucao (D-108)")
    return erros


def resolver(cfg: dict, catalogo: dict, papel: str) -> dict:
    """Agente, modelo, conexão e limites efetivos de um papel."""
    e = catalogo["especialistas"][papel]
    efetivo = {"papel": papel, "modelo": e["modelo"], "max_turnos": e.get("max_turnos", catalogo["comum"]["max_turnos"]),
               "ferramentas": e["ferramentas"], "ferramentas_negadas": catalogo["comum"]["disallowedTools"]}
    efetivo.update(cfg.get("padrao", {}))
    efetivo.update(cfg.get("papeis", {}).get(papel, {}))
    return efetivo


def main(argv: list[str]) -> int:
    cfg, cat, ag = _ler(CONFIG), _ler(CATALOGO), _ler(AGENTES)
    if argv[:1] == ["validar"]:
        erros = validar(cfg, cat, ag)
        for e in erros:
            print(f"ERRO {e}")
        print("ok" if not erros else f"{len(erros)} erro(s)")
        return 1 if erros else 0
    if len(argv) == 2 and argv[0] == "resolver" and argv[1] in cat["especialistas"]:
        print(json.dumps(resolver(cfg, cat, argv[1]), ensure_ascii=False, indent=2))
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
