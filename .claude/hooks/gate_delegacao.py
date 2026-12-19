#!/usr/bin/env python3
"""Hook PreToolUse (Agent/Task): delegação aos especialistas só dentro do plano aprovado (D-033).

O dono aprova o plano SDD (`plan.md`) de um projeto; depois disso a orquestração delega as tarefas
das fases tarefas, analisar, implementar e verificar sem pedir aprovação a cada disparo. Fora disso
(sem plano aprovado ou plano alterado nas fases tarefas a verificar, e a fase publicar; especificar, esclarecer e planejar são livres pela D-055), o
disparo precisa da aprovação do dono para ele, registrada no briefing numa linha
`Aprovação do dono: <palavras dele e quando>`.

Todo briefing de especialista declara o projeto numa linha `Projeto: <chave>`. Agentes que não são
especialistas (Explore, Plan, general-purpose) não passam por este gate.
"""
import json
import os
import re
import sys

for _fluxo in (sys.stdin, sys.stdout, sys.stderr):  # Windows: o evento chega em UTF-8, não na página de código local
    getattr(_fluxo, "reconfigure", lambda **_: None)(encoding="utf-8")
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "harness"))

PROJETO = re.compile(r"^\s*Projeto:\s*`?([A-Za-z0-9._-]+)`?", re.M)
APROVACAO = re.compile(r"^\s*Aprovação do dono:\s*\S", re.M)
OPUS_PEDIDO = re.compile(r"^\s*Opus pedido pelo dono:\s*\S", re.M)


def checar_modelo_codigo(catalogo: dict, tipo: str, ti: dict, prompt: str) -> str | None:
    """D-094: especialista de código roda em Sonnet ou Haiku; Opus só com pedido explícito do dono.

    Vale para o modelo do disparo (`model`) e, quando ele falta, para o modelo do catálogo.
    Especialistas de segurança, plano e revisão não estão nas tarefas da regra.
    """
    regra = catalogo.get("modelo_codigo") or {}
    tarefas = set(regra.get("tarefas") or [])
    permitidos = set(regra.get("modelos_permitidos") or [])
    esp = (catalogo.get("especialistas") or {}).get(tipo) or {}
    if not tarefas or not permitidos or not tarefas.intersection(esp.get("tarefas") or []):
        return None
    modelo = (ti.get("model") or esp.get("modelo") or "").lower()
    if modelo in permitidos or OPUS_PEDIDO.search(prompt):
        return None
    return (f"D-094: o especialista de código `{tipo}` roda em {' ou '.join(sorted(permitidos))}, não em `{modelo}`. "
            "O Opus fica para a verificação de plano, a segurança e o review que o dono pedir. "
            "Se o dono pediu Opus para este disparo, registre no briefing `Opus pedido pelo dono: <palavras dele e quando>`.")


def decidir(entrada: dict, raiz: Path) -> str | None:
    import estado as est  # harness/estado.py

    ti = entrada.get("tool_input") or {}
    tipo = ti.get("subagent_type") or ""
    try:
        catalogo = json.loads((raiz / "harness" / "especialistas.json").read_text(encoding="utf-8"))
        especialistas = catalogo["especialistas"]
        e = est.carregar(raiz / "harness" / "estado.json")
    except (OSError, ValueError, KeyError):
        return None  # sem catálogo ou estado legível o gate não decide (não vira ponto único de falha)
    if tipo not in especialistas:
        return None
    prompt = ti.get("prompt") or ""
    motivo_modelo = checar_modelo_codigo(catalogo, tipo, ti, prompt)
    if motivo_modelo:
        return motivo_modelo
    if APROVACAO.search(prompt):
        return None
    m = PROJETO.search(prompt)
    if not m:
        return ("D-033: o briefing de um especialista declara o projeto numa linha `Projeto: <chave>` "
                "(chaves em harness/estado.json). Se a tarefa não é de um projeto, peça a aprovação do dono "
                "para este disparo e registre no briefing `Aprovação do dono: <palavras dele e quando>`.")
    ok, motivo = est.pode_delegar(e, m.group(1), raiz)
    if ok:
        return None
    return (f"D-033: a delegação sem aprovação a cada disparo vale só dentro do plano aprovado pelo dono. {motivo}. "
            "Com a aprovação do dono para este disparo, registre no briefing `Aprovação do dono: <palavras dele e quando>`.")


def main() -> int:
    from config_harness import confirmar, desligado, pedir_confirmacao  # harness/configuracao.py
    try:
        entrada = json.load(sys.stdin)
    except ValueError:
        return 0
    raiz = Path(os.environ.get("CLAUDE_PROJECT_DIR") or entrada.get("cwd") or ".")
    motivo = None if desligado("gate_delegacao") else decidir(entrada, raiz)
    if motivo:
        json.dump({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                          "permissionDecisionReason": motivo}}, sys.stdout, ensure_ascii=False)
        return 0
    if confirmar("confirmar_delegacao"):
        tipo = (entrada.get("tool_input") or {}).get("subagent_type") or "general-purpose"
        json.dump(pedir_confirmacao(f"confirme o disparo do subagente {tipo}."), sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
