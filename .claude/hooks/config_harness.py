"""Leitura da configuração do harness pelos hooks (`harness/configuracao.py`).

A raiz vem de CLAUDE_PROJECT_DIR, ou da pasta deste arquivo. Se a configuração não puder ser lida,
o hook segue ligado e o modo assistido não pede nada: erro aqui nunca desliga um gate.
"""
from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

for _fluxo in (sys.stdin, sys.stdout, sys.stderr):  # Windows: o evento chega em UTF-8, não na página de código local
    getattr(_fluxo, "reconfigure", lambda **_: None)(encoding="utf-8")


def _modulo():
    raiz = Path(os.environ.get("CLAUDE_PROJECT_DIR") or Path(__file__).resolve().parents[2])
    arq = Path(__file__).resolve().parents[2] / "harness" / "configuracao.py"
    spec = importlib.util.spec_from_file_location("configuracao_harness", arq)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, raiz


def desligado(funcao: str) -> bool:
    try:
        mod, raiz = _modulo()
        return not mod.ativo(funcao, raiz)
    except Exception:  # noqa: BLE001 — falha na leitura mantém o gate ligado
        return False


def confirmar(acao: str) -> bool:
    try:
        mod, raiz = _modulo()
        return mod.confirmar(acao, raiz)
    except Exception:  # noqa: BLE001
        return False


def pedir_confirmacao(motivo: str) -> dict:
    return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "ask",
                                   "permissionDecisionReason": f"Modo assistido: {motivo}"}}
