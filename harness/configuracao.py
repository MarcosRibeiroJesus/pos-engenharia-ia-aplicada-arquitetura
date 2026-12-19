#!/usr/bin/env python3
"""Configuração do harness: modo de execução (assistido ou não assistido) e liga/desliga das funções.

Camadas, da mais fraca para a mais forte:
1. padrões deste arquivo (modo `nao-assistido`, tudo ligado: D-047 e D-100);
2. `harness/configuracao.json`: padrão do repositório, versionado (`--repo`);
3. `harness/configuracao.local.json`: escolha desta máquina, fora do git (padrão do menu);
4. variável `HARNESS_MODO`, só para o modo (útil em CI e em `claude -p`, que não têm quem confirme).

Modos:
- `nao-assistido`: a execução autônoma segue até o PR, interrompendo o dono só pelos critérios da
  skill `executar-tarefas`.
- `assistido`: o dono acompanha. Cada confirmação ligada vira um pedido de permissão no Claude Code
  (`commit`, `push`, disparo de subagente) ou uma pausa da skill entre tarefas.
  O modo assistido só acrescenta confirmações: o que é proibido continua proibido.

Funções travadas (constituição) aparecem no menu, mas não desligam, nem editando o arquivo à mão.
Arquivo quebrado não desliga nada: um gate que falha aberto por erro de digitação seria pior.

Uso:
  python3 harness/configuracao.py                      # menu interativo
  python3 harness/configuracao.py mostrar [--json]
  python3 harness/configuracao.py modo [assistido|nao-assistido] [--repo]
  python3 harness/configuracao.py ativar|desativar <nome> [--repo]
  python3 harness/configuracao.py ativo <funcao>        # saída 0 se ligada
  python3 harness/configuracao.py confirmar <acao>      # saída 0 se o modo assistido pede a confirmação
  python3 harness/configuracao.py restaurar [--repo]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Callable

RAIZ = Path(__file__).resolve().parents[1]
REPO = "configuracao.json"
LOCAL = "configuracao.local.json"
MODOS = ("nao-assistido", "assistido")

FUNCOES: dict[str, dict] = {
    "memoria_compartilhada": {"hook": "memoria_compartilhada", "travada": None,
                              "descricao": "Injeta as decisões do dono no início e quando mudam (D-015)"},
    "limite_contexto": {"hook": "limite_contexto", "travada": None,
                        "descricao": "Avisa e salva o handoff ao passar de 230 mil tokens (D-076)"},
    "sem_suposicoes": {"hook": "sem_suposicoes", "travada": None,
                       "descricao": "Pergunta pulada ou silêncio não vira decisão (AskUserQuestion)"},
    "gate_pergunta": {"hook": "gate_pergunta", "travada": None,
                      "descricao": "Pergunta ao dono com boa prática e tradeoff por opção (D-041)"},
    "gate_entrega": {"hook": "gate_entrega", "travada": None,
                     "descricao": "Nega push e PR sem a memória compartilhada mais recente (D-015)"},
    "gate_delegacao": {"hook": "gate_delegacao", "travada": None,
                       "descricao": "Especialista só dentro do plano aprovado (D-033)"},
    "rtk_rewrite": {"hook": "rtk_rewrite", "travada": None,
                    "descricao": "Compacta a saída do Bash com o rtk (D-067)"},
    "registrar_uso": {"hook": "registrar_uso", "travada": None,
                      "descricao": "Registra o uso de tokens a cada resposta (D-074)"},
    "gate_pr_aberto": {"hook": "gate_pr_aberto", "travada": None,
                       "descricao": "Cobra push e PR quando o plano está 100% concluído (D-101)"},
    "gate_sdd": {"hook": "gate_sdd", "travada": "constituição, Artigo I (código só na fase implementar)",
                 "descricao": "Nega edição de código antes da fase implementar"},
    "gate_execucao": {"hook": "gate_execucao",
                      "travada": "constituição, Artigos IV e V (push com força, merge, apply real)",
                      "descricao": "Nega push com força ou no main, merge e apply/destroy fora do Floci"},
}

CONFIRMACOES: dict[str, str] = {
    "confirmar_commit": "Pede o seu ok antes de cada git commit",
    "confirmar_push": "Pede o seu ok antes de cada git push e gh pr create",
    "confirmar_delegacao": "Pede o seu ok antes de cada disparo de subagente",
    "pausar_entre_tarefas": "executar-tarefas para e mostra o resumo ao fim de cada tarefa",
}
LETRAS = "abcdefghijklnoprtuvwxyz"  # sem m, q e s, que são comandos do menu


def _ler(arq: Path) -> dict:
    try:
        dados = json.loads(arq.read_text(encoding="utf-8"))
        return dados if isinstance(dados, dict) else {}
    except (OSError, ValueError):
        return {}


def _aplicar(base: dict, camada: dict) -> None:
    if camada.get("modo") in MODOS:
        base["modo"] = camada["modo"]
    for chave in ("funcoes", "confirmacoes"):
        for nome, valor in (camada.get(chave) or {}).items():
            if nome in base[chave] and isinstance(valor, bool):
                base[chave][nome] = valor


def padrao() -> dict:
    return {"modo": "nao-assistido", "funcoes": {n: True for n in FUNCOES},
            "confirmacoes": {n: True for n in CONFIRMACOES}}


def carregar(raiz: Path = RAIZ, com_ambiente: bool = True) -> dict:
    c = padrao()
    for nome in (REPO, LOCAL):
        _aplicar(c, _ler(Path(raiz) / "harness" / nome))
    for nome, f in FUNCOES.items():
        if f["travada"]:
            c["funcoes"][nome] = True
    if com_ambiente and os.environ.get("HARNESS_MODO") in MODOS:
        c["modo"] = os.environ["HARNESS_MODO"]
    return c


def ativo(funcao: str, raiz: Path = RAIZ) -> bool:
    return carregar(raiz)["funcoes"].get(funcao, True)


def modo(raiz: Path = RAIZ) -> str:
    return carregar(raiz)["modo"]


def confirmar(acao: str, raiz: Path = RAIZ) -> bool:
    c = carregar(raiz)
    return c["modo"] == "assistido" and c["confirmacoes"].get(acao, False)


def _gravar(raiz: Path, alteracao: dict, repo: bool) -> Path:
    arq = Path(raiz) / "harness" / (REPO if repo else LOCAL)
    atual = _ler(arq)
    if "modo" in alteracao:
        atual["modo"] = alteracao["modo"]
    for chave in ("funcoes", "confirmacoes"):
        if alteracao.get(chave):
            atual.setdefault(chave, {}).update(alteracao[chave])
    arq.write_text(json.dumps(atual, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return arq


def _diferenca(c: dict, base: dict) -> dict:
    alt: dict = {}
    if c["modo"] != base["modo"]:
        alt["modo"] = c["modo"]
    for chave in ("funcoes", "confirmacoes"):
        mud = {n: v for n, v in c[chave].items() if v != base[chave][n]}
        if mud:
            alt[chave] = mud
    return alt


def _texto(c: dict, numerado: bool = False) -> str:
    sim = lambda v: "[x]" if v else "[ ]"  # noqa: E731
    linhas = [f"Modo de execução: {c['modo']}" + ("   (m: alternar)" if numerado else ""), "",
              "Funções (hooks do harness):"]
    for i, (nome, f) in enumerate(FUNCOES.items(), 1):
        trava = f"  travada: {f['travada']}" if f["travada"] else ""
        pre = f"{i:>2}. " if numerado else "  "
        linhas.append(f"{pre}{sim(c['funcoes'][nome])} {nome:<22} {f['descricao']}{trava}")
    vale = "valem agora" if c["modo"] == "assistido" else "só valem no modo assistido"
    linhas += ["", f"Confirmações do modo assistido ({vale}):"]
    for letra, (nome, desc) in zip(LETRAS, CONFIRMACOES.items()):
        pre = f" {letra}. " if numerado else "  "
        linhas.append(f"{pre}{sim(c['confirmacoes'][nome])} {nome:<22} {desc}")
    return "\n".join(linhas)


def menu(raiz: Path = RAIZ, entrada: Callable[[str], str] = input, repo: bool = False) -> int:
    """Menu interativo. Grava só a diferença em relação ao que já valia, ao sair com `s`."""
    base = carregar(raiz, com_ambiente=False)
    c = json.loads(json.dumps(base))
    nomes, confs = list(FUNCOES), list(CONFIRMACOES)
    destino = REPO if repo else LOCAL
    while True:
        print("\n" + _texto(c, numerado=True))
        print(f"\nnúmero ou letra: liga/desliga · m: modo · s: salvar em harness/{destino} · q: sair sem salvar")
        try:
            tecla = entrada("> ").strip().lower()
        except (EOFError, StopIteration):
            tecla = "q"
        if tecla == "q":
            print("Nada gravado.")
            return 0
        if tecla == "s":
            alt = _diferenca(c, base)
            if alt:
                print(f"Gravado em {_gravar(raiz, alt, repo)}.")
            else:
                print("Nada mudou.")
            return 0
        if tecla == "m":
            c["modo"] = MODOS[1 - MODOS.index(c["modo"])]
        elif tecla.isdigit() and 1 <= int(tecla) <= len(nomes):
            nome = nomes[int(tecla) - 1]
            if FUNCOES[nome]["travada"]:
                print(f"{nome} está travada: {FUNCOES[nome]['travada']}.")
            else:
                c["funcoes"][nome] = not c["funcoes"][nome]
        elif len(tecla) == 1 and tecla in LETRAS[:len(confs)]:
            nome = confs[LETRAS.index(tecla)]
            c["confirmacoes"][nome] = not c["confirmacoes"][nome]
        else:
            print(f"Opção desconhecida: {tecla!r}.")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Configura o modo de execução e as funções do harness.")
    p.add_argument("--raiz", default=str(RAIZ), help=argparse.SUPPRESS)
    sub = p.add_subparsers(dest="cmd")
    m = sub.add_parser("menu")
    m.add_argument("--repo", action="store_true")
    sub.add_parser("mostrar").add_argument("--json", action="store_true")
    mo = sub.add_parser("modo")
    mo.add_argument("valor", nargs="?")
    mo.add_argument("--repo", action="store_true")
    for nome in ("ativar", "desativar"):
        s = sub.add_parser(nome)
        s.add_argument("nome")
        s.add_argument("--repo", action="store_true")
    sub.add_parser("ativo").add_argument("nome")
    sub.add_parser("confirmar").add_argument("nome")
    sub.add_parser("restaurar").add_argument("--repo", action="store_true")
    a = p.parse_args(argv)
    raiz = Path(a.raiz)

    if a.cmd in (None, "menu"):
        return menu(raiz, repo=getattr(a, "repo", False))
    if a.cmd == "mostrar":
        c = carregar(raiz)
        print(json.dumps(c, ensure_ascii=False, indent=2) if a.json else _texto(c))
        return 0
    if a.cmd == "modo":
        if not a.valor:
            print(modo(raiz))
            return 0
        if a.valor not in MODOS:
            print(f"Modo desconhecido: {a.valor}. Use um destes: {', '.join(MODOS)}.")
            return 2
        print(f"Modo {a.valor} gravado em {_gravar(raiz, {'modo': a.valor}, a.repo)}.")
        return 0
    if a.cmd in ("ativar", "desativar", "ativo", "confirmar"):
        nome = a.nome
        if nome not in FUNCOES and nome not in CONFIRMACOES:
            print(f"Nome desconhecido: {nome}. Funções: {', '.join(FUNCOES)}. "
                  f"Confirmações: {', '.join(CONFIRMACOES)}.")
            return 2
        if a.cmd == "ativo":
            return 0 if (ativo(nome, raiz) if nome in FUNCOES else carregar(raiz)["confirmacoes"][nome]) else 1
        if a.cmd == "confirmar":
            return 0 if confirmar(nome, raiz) else 1
        ligar = a.cmd == "ativar"
        if nome in FUNCOES and FUNCOES[nome]["travada"] and not ligar:
            print(f"{nome} está travada: {FUNCOES[nome]['travada']}. Mudar isso é decisão do dono sobre a constituição.")
            return 2
        chave = "funcoes" if nome in FUNCOES else "confirmacoes"
        arq = _gravar(raiz, {chave: {nome: ligar}}, a.repo)
        print(f"{nome} {'ligada' if ligar else 'desligada'} em {arq}.")
        return 0
    if a.cmd == "restaurar":
        arq = raiz / "harness" / (REPO if a.repo else LOCAL)
        if arq.exists():
            arq.unlink()
        print(f"{arq.name} removido; valem as camadas abaixo dele.")
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
