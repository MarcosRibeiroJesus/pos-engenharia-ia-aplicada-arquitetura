#!/usr/bin/env python3
"""Hook PreToolUse (Agent/Task): o coordenador repassa o manifesto atual a cada especialista (D-117).

Subagente não herda o histórico da conversa do coordenador: o que ele sabe da execução é o que
vem no briefing. Na fase `implementar`, todo briefing de especialista de projeto (`Projeto: <chave>`)
precisa trazer o bloco de `python3 harness/manifesto.py contexto <chave> --tarefa <Txxx>`, que tem a
linha `Manifesto: <sha12>`. Este gate nega o disparo:
- sem a linha `Manifesto:` (o coordenador esqueceu de carregar o estado);
- com um sha diferente do manifesto atual (cópia velha, de antes da última tarefa ou de antes da queda);
- com o bloco de outra tarefa (linha `Manifesto-tarefa:` diferente da tarefa do briefing);
- quando a tarefa do briefing (`Tarefa: Txxx`, ou o primeiro `Txxx` fora do bloco do manifesto) já está
  concluída no manifesto (o trabalho seria repetido).

Falha aberto: sem estado, sem catálogo ou com erro de leitura, não decide (não vira ponto único de
falha). Agentes que não são especialistas (Explore, Plan, general-purpose) não passam por aqui.
"""
import json
import os
import re
import sys
from pathlib import Path

PROJETO = re.compile(r"^\s*Projeto:\s*`?([A-Za-z0-9._-]+)`?", re.M)
MANIFESTO = re.compile(r"^\s*Manifesto:\s*`?([0-9a-f]{12})`?", re.M)
MANIFESTO_TAREFA = re.compile(r"^\s*Manifesto-tarefa:\s*`?(T\d{3,4}[a-z]?)\b", re.M)
TAREFA = re.compile(r"^\s*Tarefa:\s*`?(T\d{3,4}[a-z]?)\b", re.M)
QUALQUER_TAREFA = re.compile(r"(?<![A-Za-z0-9])(T\d{3,4}[a-z]?)(?![0-9A-Za-z])")
# O bloco colado do manifesto lista tarefas já feitas; ele vai do título até a primeira linha vazia.
BLOCO = re.compile(r"^## Manifesto da execução.*?(?:\n\s*\n|\Z)", re.M | re.S)


def decidir(entrada: dict, raiz: Path) -> str | None:
    sys.path.insert(0, str(raiz / "harness"))
    try:
        import estado as est  # harness/estado.py
        import manifesto as man  # harness/manifesto.py
    except ImportError:
        return None
    ti = entrada.get("tool_input") or {}
    try:
        especialistas = json.loads((raiz / "harness" / "especialistas.json").read_text(encoding="utf-8"))["especialistas"]
        e = est.carregar(raiz / "harness" / "estado.json")
    except (OSError, ValueError, KeyError):
        return None
    if (ti.get("subagent_type") or "") not in especialistas:
        return None
    prompt = ti.get("prompt") or ""
    m = PROJETO.search(prompt)
    if not m:
        return None  # sem projeto, o gate_delegacao (D-033) já decide
    chave = m.group(1)
    projeto = next((p for p in e.get("projetos", []) if p.get("chave") == chave), None)
    if not projeto or projeto.get("fase") != "implementar":
        return None
    try:
        atual = man.sha_atual(raiz, chave)
        dados = man.carregar(raiz, chave)
    except man.ErroManifesto as erro:
        return f"D-117: o manifesto de {chave} não pôde ser lido: {erro}"
    t = TAREFA.search(prompt) or QUALQUER_TAREFA.search(BLOCO.sub("", prompt))
    tarefa = t.group(1) if t else None
    if atual is None:
        exemplo = tarefa or "<Txxx>"
        return (f"D-117: {chave} está em `implementar` e ainda não tem manifesto de estado. Antes de delegar, rode "
                f"`python3 harness/manifesto.py iniciar {chave} {exemplo} --especialista <nome>` e cole no briefing "
                f"a saída de `python3 harness/manifesto.py contexto {chave} --tarefa {exemplo}` (traz a linha "
                "`Manifesto: <sha>`), para o trabalho sobreviver a uma queda.")
    if tarefa and dados["tarefas"].get(tarefa, {}).get("status") == "concluida":
        return (f"D-117: {tarefa} já está concluída no manifesto de {chave} (commit "
                f"{dados['tarefas'][tarefa].get('commit')}); delegar de novo repetiria trabalho. Rode "
                f"`python3 harness/manifesto.py retomar {chave}` para ver o que falta.")
    linha = MANIFESTO.search(prompt)
    if not linha:
        return (f"D-117: o briefing não traz o manifesto de {chave}. Cole nele a saída de "
                f"`python3 harness/manifesto.py contexto {chave}"
                f"{' --tarefa ' + tarefa if tarefa else ''}` (com a linha `Manifesto: {atual}`): o especialista "
                "não herda o histórico do coordenador e precisa saber o que já foi feito.")
    if linha.group(1) != atual:
        return (f"D-117: o manifesto do briefing ({linha.group(1)}) está desatualizado; o atual de {chave} é {atual}. "
                f"Gere o bloco de novo com `python3 harness/manifesto.py contexto {chave}"
                f"{' --tarefa ' + tarefa if tarefa else ''}`.")
    da_tarefa = MANIFESTO_TAREFA.search(prompt)
    if tarefa and (not da_tarefa or da_tarefa.group(1) != tarefa):
        return (f"D-117: o bloco do manifesto no briefing é "
                f"{'da ' + da_tarefa.group(1) if da_tarefa else 'genérico'}, mas o briefing é da {tarefa}. Gere o "
                f"bloco desta tarefa com `python3 harness/manifesto.py contexto {chave} --tarefa {tarefa}`: ele traz o "
                "ponto em que a tentativa anterior parou.")
    return None


def main() -> int:
    try:
        entrada = json.load(sys.stdin)
    except ValueError:
        return 0
    raiz = Path(os.environ.get("CLAUDE_PROJECT_DIR") or entrada.get("cwd") or ".")
    try:
        motivo = decidir(entrada, raiz)
    except Exception:  # noqa: BLE001 - o gate nunca trava a sessão por erro próprio
        return 0
    if motivo:
        json.dump({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                          "permissionDecisionReason": motivo}}, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main())
