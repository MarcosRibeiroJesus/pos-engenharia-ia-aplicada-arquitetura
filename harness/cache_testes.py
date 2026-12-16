"""Cache de resultado de testes pelo conteúdo do código (D-111).

Testes e verificações determinísticos dão o mesmo resultado para o mesmo código. Este script
guarda o resultado verde de um comando pela chave (conteúdo da árvore de trabalho, comando,
versões do ambiente) e, quando a sessão ou o especialista volta ao mesmo código, devolve o
resultado sem rodar de novo e sem trazer a saída inteira para o contexto.

A chave é o tree do git calculado sobre a árvore de trabalho inteira (arquivos rastreados e
não rastreados, respeitando o .gitignore), num índice temporário. Num commit limpo, é o tree do
commit; com mudança não comitada, a chave muda junto. Ficam fora da chave só os registros que não
afetam teste (`harness/uso/`).

Regras:
  - só resultado verde (saída 0) entra no cache; falha sempre roda de novo;
  - entrada vale por 7 dias;
  - não use para teste que depende de estado externo (integração no Floci, rede, conta AWS):
    o conteúdo do código não captura esse estado.

Uso:
  python3 harness/cache_testes.py rodar <nome> [--sem-cache] [--env VAR ...] -- <comando...>
  python3 harness/cache_testes.py limpar
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

FORA_DA_CHAVE = ("harness/uso",)
VALIDADE_S = 7 * 24 * 3600
LINHAS_RESUMO = 15


def _git(raiz: Path, *args: str, env: dict | None = None) -> str:
    r = subprocess.run(["git", *args], cwd=raiz, capture_output=True, text=True, env=env)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or f"git {' '.join(args)} falhou")
    return r.stdout.strip()


def pasta_cache(raiz: Path) -> Path:
    gitdir = Path(_git(raiz, "rev-parse", "--git-common-dir"))
    return (gitdir if gitdir.is_absolute() else raiz / gitdir) / "harness-cache-testes"


def tree_da_arvore(raiz: Path) -> str:
    """Tree do git da árvore de trabalho inteira, sem tocar no índice real."""
    with tempfile.TemporaryDirectory() as tmp:
        indice = Path(tmp) / "index"
        real = Path(_git(raiz, "rev-parse", "--git-path", "index"))
        real = real if real.is_absolute() else raiz / real
        if real.exists():
            shutil.copyfile(real, indice)
        env = {**os.environ, "GIT_INDEX_FILE": str(indice)}
        _git(raiz, "add", "-A", "--", ".", env=env)
        for caminho in FORA_DA_CHAVE:
            _git(raiz, "rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", caminho, env=env)
        return _git(raiz, "write-tree", env=env)


def chave(raiz: Path, comando: list[str], variaveis: list[str]) -> str:
    partes = {
        "tree": tree_da_arvore(raiz),
        "comando": comando,
        "python": sys.version,
        "sistema": platform.platform(),
        "env": {v: os.environ.get(v) for v in sorted(variaveis)},
    }
    return hashlib.sha256(json.dumps(partes, sort_keys=True).encode()).hexdigest()


def rodar(raiz: Path, nome: str, comando: list[str], variaveis: list[str], sem_cache: bool = False,
          agora=time.time) -> int:
    pasta = pasta_cache(raiz)
    k = chave(raiz, comando, variaveis)
    arq = pasta / f"{k}.json"
    if not sem_cache and arq.exists():
        reg = json.loads(arq.read_text(encoding="utf-8"))
        if agora() - reg["quando"] <= VALIDADE_S:
            print(f"cache: {nome} verde para este código (rodado há {int((agora() - reg['quando']) // 60)} min, "
                  f"{reg['duracao_s']:.0f} s poupados). Rode com --sem-cache para repetir.")
            return 0
    inicio = agora()
    r = subprocess.run(comando, cwd=raiz, capture_output=True, text=True)
    saida = (r.stdout + r.stderr).rstrip().splitlines()
    pasta.mkdir(parents=True, exist_ok=True)
    log = pasta / f"{nome.replace('/', '_')}-ultimo.log"
    log.write_text("\n".join(saida) + "\n", encoding="utf-8")
    print("\n".join(saida[-LINHAS_RESUMO:]))
    print(f"(saída completa em {log})")
    if r.returncode == 0:
        arq.write_text(json.dumps({"nome": nome, "comando": comando, "quando": agora(),
                                   "duracao_s": agora() - inicio}), encoding="utf-8")
    return r.returncode


def limpar(raiz: Path) -> None:
    shutil.rmtree(pasta_cache(raiz), ignore_errors=True)


def main(argv: list[str]) -> int:
    if "--" in argv:
        i = argv.index("--")
        argv, comando = argv[:i], argv[i + 1:]
    else:
        comando = []
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="acao", required=True)
    r = sub.add_parser("rodar")
    r.add_argument("nome")
    r.add_argument("--sem-cache", action="store_true")
    r.add_argument("--env", action="append", default=[], help="variável de ambiente que entra na chave")
    sub.add_parser("limpar")
    a = p.parse_args(argv)
    try:
        raiz = Path(_git(Path.cwd(), "rev-parse", "--show-toplevel"))
    except RuntimeError as e:
        print(f"cache_testes: {e}", file=sys.stderr)
        return 2
    if a.acao == "limpar":
        limpar(raiz)
        return 0
    if not comando:
        p.error("informe o comando depois de --")
    return rodar(raiz, a.nome, comando, a.env, a.sem_cache)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
