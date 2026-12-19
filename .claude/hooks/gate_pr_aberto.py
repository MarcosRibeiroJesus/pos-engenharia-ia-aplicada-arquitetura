#!/usr/bin/env python3
"""Hook Stop (D-101): trabalho concluído termina com push e PR aberto para o main.

Concluído = 100% das tarefas do plano (`specs/<chave>/tasks.md`, ignorando as [DONO]) com TDD e review.
- Branch de projeto (campo `branch` em harness/estado.json): bloqueia só com todas as tarefas `[x]` e
  (commits sem push ou sem upstream, ou nenhum PR aberto). Tarefa aberta = em andamento: não bloqueia.
- Branch fora de projeto (harness, docs): conservador. Bloqueia com commits à frente de origin/main e
  (sem push ou sem PR aberto), a menos que o último commit comece com "wip".
Qualquer erro sai sem bloquear. Sem saída quando tudo está em ordem.
"""
import json
import os
import re
import shutil
import subprocess
import sys

for _fluxo in (sys.stdin, sys.stdout, sys.stderr):  # Windows: o evento chega em UTF-8, não na página de código local
    getattr(_fluxo, "reconfigure", lambda **_: None)(encoding="utf-8")

IGNORADOS = {"main", "memoria-compartilhada", "HEAD", ""}


def _git(cwd, *args):
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=15)
    return r.returncode, r.stdout.strip()


def _pr_aberto(cwd, branch):
    """True/False, ou None quando desconhecido (gh ausente ou com falha)."""
    gh = shutil.which("gh")  # resolve .cmd/.exe no Windows
    if not gh:
        return None
    try:
        r = subprocess.run([gh, "pr", "list", "--head", branch, "--state", "open", "--json", "number"],
                           cwd=cwd, capture_output=True, text=True, timeout=10)
        if r.returncode != 0:
            return None
        return len(json.loads(r.stdout or "[]")) > 0
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


_TAREFA = re.compile(r"^\s*-\s*\[( |x|X)\]\s*T\d+")


def _plano_concluido(raiz, branch):
    """None se o branch não é de projeto; True/False conforme as tarefas (exceto [DONO])."""
    try:
        with open(os.path.join(raiz, "harness", "estado.json"), encoding="utf-8") as f:
            projetos = json.load(f).get("projetos", [])
    except (OSError, ValueError):
        return None
    proj = next((p for p in projetos if p.get("branch") == branch), None)
    if proj is None:
        return None
    try:
        with open(os.path.join(raiz, proj.get("specs") or f"specs/{proj['chave']}/", "tasks.md"), encoding="utf-8") as f:
            linhas = f.read().splitlines()
    except OSError:
        return False
    tarefas = [m.group(1) for ln in linhas if "[DONO]" not in ln for m in [_TAREFA.match(ln)] if m]
    return bool(tarefas) and all(t in ("x", "X") for t in tarefas)


def decidir(evento):
    try:
        if evento.get("stop_hook_active"):
            return None
        cwd = evento.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
        rc, branch = _git(cwd, "rev-parse", "--abbrev-ref", "HEAD")
        if rc != 0 or branch in IGNORADOS:
            return None
        rc, _ = _git(cwd, "rev-parse", "--verify", "--quiet", "origin/main")
        if rc != 0:
            return None
        rc, a_frente = _git(cwd, "rev-list", "--count", "origin/main..HEAD")
        if rc != 0 or int(a_frente or 0) == 0:
            return None
        rc, nao_enviados = _git(cwd, "rev-list", "--count", "@{upstream}..HEAD")
        sem_push = rc != 0 or int(nao_enviados or 0) > 0
        rc, raiz = _git(cwd, "rev-parse", "--show-toplevel")
        concluido = _plano_concluido(raiz, branch) if rc == 0 else None
        if concluido is False:
            return None  # projeto em andamento
        if concluido is None:  # fora de projeto: conservador
            _, assunto = _git(cwd, "log", "-1", "--format=%s")
            if assunto.lower().startswith("wip"):
                return None
        sem_pr = _pr_aberto(cwd, branch) is False
        if sem_push or sem_pr:
            return {"decision": "block", "reason": (
                f"D-101: o branch {branch} tem trabalho sem PR aberto (ou commits sem push). "
                "Concluído = 100% das tarefas do plano com TDD e review. Se é o caso, faça push e abra/atualize o PR para o main; "
                "se ainda está em andamento, diga isso em uma linha e pare.")}
    except Exception:  # o hook nunca trava a sessão
        return None
    return None


def main():
    from config_harness import desligado  # harness/configuracao.py (menu de configuração)
    if desligado("gate_pr_aberto"):
        return 0
    try:
        evento = json.load(sys.stdin)
    except ValueError:
        return 0
    saida = decidir(evento if isinstance(evento, dict) else {})
    if saida:
        print(json.dumps(saida, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
