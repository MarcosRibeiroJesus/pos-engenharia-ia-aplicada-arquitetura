#!/usr/bin/env python3
"""Hook PreToolUse (AskUserQuestion): formato das perguntas ao dono (D-041).

O dono responde só no chat, por múltipla escolha. Cada pergunta precisa:
- explicar o porquê pelo nome da boa prática, ou seja, como o exame trata o assunto (D-036): o
  enunciado traz "Boa prática";
- dizer o tradeoff de cada opção: toda opção tem descrição.
Sem isso, o hook nega a chamada e diz o que falta.
"""
import json
import re
import sys

for _fluxo in (sys.stdin, sys.stdout, sys.stderr):  # Windows: o evento chega em UTF-8, não na página de código local
    getattr(_fluxo, "reconfigure", lambda **_: None)(encoding="utf-8")

BOA_PRATICA = re.compile(r"boa pr[áa]tica", re.IGNORECASE)


MOTIVO_D100 = ("D-100: o projeto está definido; não pergunte se pode continuar, siga. "
               "Pergunte só decisões do dono (D-041).")

# Pedido de permissão para continuar: a última frase do enunciado começa com um verbo modal
# ("posso", "pode", "devo", "quer que eu", "should I"...) seguido de continuar/seguir/prosseguir/avançar,
# ou é só "Continue?"/"Proceed?"/"Should I go ahead?". Conservador: com "ou"/"or" a frase oferece uma escolha.
_PEDIDO_CONTINUAR = re.compile(
    r"^\W*(?:"
    r"(?:posso|podemos|pode|podes|devo|devemos|vamos|quer(?:es)? que eu|quer(?:es)? que a gente|deseja que eu|"
    r"can i|may i|should i|shall i|shall we|should we|can we|do you want me to|would you like me to|want me to)"
    r"\W+(?:\w+\W+){0,2}?"
    r"(?:continuar|continue|continuo|seguir|siga|prosseguir|prossiga|proceed|avan[çc]ar|avance|go ahead|go on|move on|ir para a pr[óo]xima|"
    r"pr[óo]xima (?:etapa|tarefa|fase)|next (?:step|task|phase))"
    r"|(?:continue|proceed|continuar|prosseguir|seguir|avan[çc]ar)"
    r")\b[^?]*\??\W*$",
    re.IGNORECASE)
_ESCOLHA = re.compile(r"\b(?:ou|or)\b", re.IGNORECASE)
_SO_SIM_NAO = {"sim", "não", "nao", "yes", "no", "ok", "continuar", "continue", "parar", "stop", "seguir",
               "prosseguir", "proceed", "avançar", "cancelar", "cancel"}


def _ultima_frase(enunciado: str) -> str:
    frases = [f.strip() for f in re.split(r"(?<=[.!?:])\s+|\n+", enunciado) if f.strip()]
    return frases[-1] if frases else ""


def pede_para_continuar(q: dict) -> bool:
    """D-100: enunciado que só pede permissão para continuar, ou opções só de sim/não/continuar/parar."""
    frase = _ultima_frase(q.get("question") or "")
    if frase and _PEDIDO_CONTINUAR.match(frase) and not _ESCOLHA.search(frase):
        return True
    rotulos = [(o.get("label") or "").strip().lower().rstrip(".!?") for o in q.get("options") or []]
    return bool(rotulos) and all(r in _SO_SIM_NAO for r in rotulos)


def problemas(entrada: dict, pausa_assistida: bool = False) -> list[str]:
    """`pausa_assistida`: modo assistido com pausa entre tarefas (D-116), em que perguntar se segue é o pedido do dono."""
    erros = []
    for i, q in enumerate((entrada.get("tool_input") or {}).get("questions") or [], 1):
        rotulo = q.get("header") or f"pergunta {i}"
        if pede_para_continuar(q) and not pausa_assistida:
            erros.append(MOTIVO_D100.removesuffix("."))
        if not BOA_PRATICA.search(q.get("question") or ""):
            erros.append(f"{rotulo}: explique o porquê pelo nome da boa prática (escreva 'Boa prática: ...' "
                         "no enunciado, com o erro comum que ela evita)")
        sem_tradeoff = [o.get("label", "?") for o in q.get("options") or [] if not (o.get("description") or "").strip()]
        if sem_tradeoff:
            erros.append(f"{rotulo}: dê o tradeoff de cada opção na descrição (faltando em {', '.join(sem_tradeoff)})")
    return erros


def main() -> int:
    from config_harness import confirmar, desligado  # harness/configuracao.py (menu de configuração)
    if desligado("gate_pergunta"):
        return 0
    try:
        entrada = json.load(sys.stdin)
    except ValueError:
        return 0
    erros = problemas(entrada, pausa_assistida=confirmar("pausar_entre_tarefas"))
    if erros:
        motivo = "D-041: pergunta ao dono fora do formato. " + "; ".join(erros) + "."
        json.dump({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                          "permissionDecisionReason": motivo}}, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
