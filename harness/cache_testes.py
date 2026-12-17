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
  - o registro guarda chave, tree, comando e saída, e só vale se tudo bater; data no futuro invalida;
  - a chave inclui as variáveis que mudam a execução (PATH, PYTHONPATH, VIRTUAL_ENV, NODE_OPTIONS,
    NODE_ENV), o executável resolvido e os arquivos passados em --arquivo (por exemplo
    node_modules/.package-lock.json, que o .gitignore esconde do tree);
  - a chave é recalculada depois da execução: se o código mudou durante o teste, nada é guardado;
  - a verificação de uma tarefa delegada roda com --sem-cache: o cache poupa a releitura do mesmo
    código, não serve de prova de que a mudança de outro agente passou;
  - entrada vale por 7 dias;
  - não use para teste que depende de estado externo (integração no Floci, rede, conta AWS):
    o conteúdo do código não captura esse estado.

Uso:
  python3 harness/cache_testes.py rodar <nome> [--sem-cache] [--env VAR ...] [--arquivo CAMINHO ...] -- <comando...>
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
ENV_PADRAO = ("PATH", "PYTHONPATH", "VIRTUAL_ENV", "NODE_OPTIONS", "NODE_ENV")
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
        indice = Path(tmp) / "index"  # índice novo: ignora assume-unchanged e skip-worktree do índice real
        env = {**os.environ, "GIT_INDEX_FILE": str(indice)}
        _git(raiz, "add", "-A", "--", ".", env=env)
        for caminho in FORA_DA_CHAVE:
            _git(raiz, "rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", caminho, env=env)
        return _git(raiz, "write-tree", env=env)


def _executavel(comando: list[str]) -> dict:
    caminho = shutil.which(comando[0]) if comando else None
    if not caminho:
        return {"nome": comando[0] if comando else None}
    st = os.stat(caminho)
    return {"caminho": os.path.realpath(caminho), "tamanho": st.st_size, "mtime": st.st_mtime_ns}


def _arquivos(raiz: Path, arquivos: list[str]) -> dict:
    saida = {}
    for a in sorted(arquivos):
        p = raiz / a
        saida[a] = hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None
    return saida


def chave(raiz: Path, comando: list[str], variaveis: list[str], arquivos: list[str] = ()) -> tuple[str, str]:
    """Chave do cache e o tree que ela cobre."""
    tree = tree_da_arvore(raiz)
    partes = {
        "tree": tree,
        "comando": comando,
        "executavel": _executavel(comando),
        "python": sys.version,
        "sistema": platform.platform(),
        "env": {v: os.environ.get(v) for v in sorted(set(variaveis) | set(ENV_PADRAO))},
        "arquivos": _arquivos(raiz, list(arquivos)),
    }
    return hashlib.sha256(json.dumps(partes, sort_keys=True).encode()).hexdigest(), tree


def _registro_valido(reg: dict, k: str, tree: str, comando: list[str], agora: float) -> bool:
    return (isinstance(reg, dict) and reg.get("chave") == k and reg.get("tree") == tree
            and reg.get("comando") == comando and reg.get("saida") == 0
            and isinstance(reg.get("quando"), (int, float)) and 0 <= agora - reg["quando"] <= VALIDADE_S)


def rodar(raiz: Path, nome: str, comando: list[str], variaveis: list[str], sem_cache: bool = False,
          agora=time.time, arquivos: list[str] = ()) -> int:
    pasta = pasta_cache(raiz)
    k, tree = chave(raiz, comando, variaveis, arquivos)
    arq = pasta / f"{k}.json"
    if not sem_cache and arq.exists():
        try:
            reg = json.loads(arq.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            reg = None
        if _registro_valido(reg, k, tree, comando, agora()):
            print(f"cache: {nome} verde para este código (rodado há {int((agora() - reg['quando']) // 60)} min, "
                  f"{reg['duracao_s']:.0f} s poupados). Rode com --sem-cache para repetir.")
            registrar_acerto(raiz, reg, agora())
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
        depois, _ = chave(raiz, comando, variaveis, arquivos)
        if depois != k:
            print("cache: o código mudou durante a execução; resultado não guardado.")
        else:
            arq.write_text(json.dumps({"nome": nome, "chave": k, "tree": tree, "comando": comando, "saida": 0,
                                       "quando": agora(), "duracao_s": agora() - inicio,
                                       "bytes_omitidos": len("\n".join(saida[:-LINHAS_RESUMO]).encode())}),
                          encoding="utf-8")
    return r.returncode


def registrar_acerto(raiz: Path, reg: dict, quando: float) -> None:
    """Economia observável (painel de economia): um arquivo por worktree e dia em harness/uso/economia/,
    que o pre-commit inclui como o resto do registro de uso. Só números; nunca derruba o comando.
    O registro vem de commits (dado de terceiros): recusa symlink e caminho fora da pasta, e ignora
    conteúdo que não seja objeto com números finitos."""
    import hashlib
    import math
    try:
        base = raiz / "harness" / "uso" / "economia"
        if base.is_symlink() or (raiz / "harness" / "uso").is_symlink():
            return
        dia = time.strftime("%Y-%m-%d", time.gmtime(quando))
        h = hashlib.sha256(str(raiz.resolve()).encode()).hexdigest()[:8]
        arq = base / f"cache-testes-{dia}-{h}.json"
        base.mkdir(parents=True, exist_ok=True)
        if arq.is_symlink() or arq.resolve().parent != base.resolve():
            return

        def num(d, k):
            v = d.get(k, 0) if isinstance(d, dict) else 0
            return float(v) if isinstance(v, (int, float)) and math.isfinite(v) and v >= 0 else 0.0

        try:
            atual = json.loads(arq.read_text(encoding="utf-8")) if arq.exists() else {}
        except ValueError:
            atual = {}
        novo = {"peca": "cache-testes", "dia": dia, "acertos": int(num(atual, "acertos")) + 1,
                "segundos": round(num(atual, "segundos") + num(reg, "duracao_s"), 1),
                "bytes_omitidos": int(num(atual, "bytes_omitidos") + num(reg, "bytes_omitidos"))}
        fd = os.open(arq, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o644)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(json.dumps(novo) + "\n")
    except Exception:  # noqa: BLE001 - registro de economia nunca muda o resultado do teste
        pass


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
    r.add_argument("--arquivo", action="append", default=[], help="arquivo (mesmo ignorado pelo git) que entra na chave")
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
    return rodar(raiz, a.nome, comando, a.env, a.sem_cache, arquivos=a.arquivo)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
