"""Observabilidade das chamadas de ferramenta em SQLite (D-115): quais modelos, tools e servidores MCP
mais falham, e onde o agente retentou o que não devia.

Uma linha por chamada de ferramenta (não só os erros, para dar a taxa de falha), com a sessão, o fio
(principal ou subagente), o modelo que fez a chamada, a tool, o servidor MCP, se deu erro, o tipo do
erro (contrato D-112) e se foi retentativa indevida. O hook `registrar_uso.py` grava a sessão a cada
resposta; `importar` refaz a base a partir dos transcripts da máquina.

A base é local (fora do repositório público): `<git-common-dir>/harness-observabilidade.sqlite`, ou o
caminho em HARNESS_OBS_DB. O agregado público continua em harness/uso/<sessao>.json.

Uso:  python3 harness/observabilidade.py piores [--por modelo|tool|mcp] [--min N]
      python3 harness/observabilidade.py importar [--transcripts DIR]
      python3 harness/observabilidade.py sql "<SELECT ...>"
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import erros_ferramenta as ef  # noqa: E402

NOME = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
ESQUEMA = """
CREATE TABLE IF NOT EXISTS chamadas (
  sessao TEXT NOT NULL, fio TEXT NOT NULL, tool_use_id TEXT NOT NULL, quando TEXT,
  modelo TEXT, tool TEXT NOT NULL, servidor_mcp TEXT, erro INTEGER NOT NULL DEFAULT 0, tipo TEXT,
  retentativa_indevida INTEGER NOT NULL DEFAULT 0, branch TEXT,
  PRIMARY KEY (sessao, fio, tool_use_id));
CREATE INDEX IF NOT EXISTS ix_chamadas_modelo ON chamadas(modelo);
CREATE INDEX IF NOT EXISTS ix_chamadas_tool ON chamadas(tool);
CREATE INDEX IF NOT EXISTS ix_chamadas_mcp ON chamadas(servidor_mcp);
CREATE VIEW IF NOT EXISTS falhas_por_modelo AS
  SELECT modelo AS chave, COUNT(*) AS chamadas, SUM(erro) AS erros, ROUND(100.0 * SUM(erro) / COUNT(*), 1) AS taxa,
         SUM(retentativa_indevida) AS indevidas FROM chamadas GROUP BY modelo;
CREATE VIEW IF NOT EXISTS falhas_por_tool AS
  SELECT tool AS chave, COUNT(*) AS chamadas, SUM(erro) AS erros, ROUND(100.0 * SUM(erro) / COUNT(*), 1) AS taxa,
         SUM(retentativa_indevida) AS indevidas FROM chamadas GROUP BY tool;
CREATE VIEW IF NOT EXISTS falhas_por_mcp AS
  SELECT servidor_mcp AS chave, COUNT(*) AS chamadas, SUM(erro) AS erros, ROUND(100.0 * SUM(erro) / COUNT(*), 1) AS taxa,
         SUM(retentativa_indevida) AS indevidas FROM chamadas WHERE servidor_mcp IS NOT NULL GROUP BY servidor_mcp;
CREATE VIEW IF NOT EXISTS falhas_por_tipo AS
  SELECT COALESCE(tipo, 'ok') AS chave, COUNT(*) AS chamadas FROM chamadas GROUP BY tipo;
"""


def caminho_base(raiz: Path | None = None) -> Path:
    if os.environ.get("HARNESS_OBS_DB"):
        return Path(os.environ["HARNESS_OBS_DB"])
    raiz = raiz or AQUI.parent
    try:
        comum = subprocess.run(["git", "-C", str(raiz), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                               capture_output=True, text=True, timeout=5, check=True).stdout.strip()
        return Path(comum) / "harness-observabilidade.sqlite"
    except (OSError, subprocess.SubprocessError):
        return Path.home() / ".cache" / "harness-observabilidade.sqlite"


def abrir(caminho: Path) -> sqlite3.Connection:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(caminho, timeout=5)
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(ESQUEMA)
    return con


def _limpo(v: str, padrao: str = "invalido") -> str:
    return v if NOME.match(v or "") else padrao


def separar(nome: str) -> tuple[str, str | None]:
    """(tool, servidor MCP). Nomes vêm do modelo: só ficam os que cabem no formato de nome."""
    if nome.startswith("mcp__") and "__" in nome[5:]:
        servidor, tool = nome[5:].split("__", 1)
        return f"mcp__{_limpo(servidor)}__{_limpo(tool)}", _limpo(servidor)
    return _limpo(nome), None


def linhas(arquivo: Path, sessao: str, branch: str = "") -> list[tuple]:
    """Uma linha por chamada de ferramenta do transcript, com o modelo da mensagem que a fez."""
    fio = "principal" if arquivo.parent.name != "subagents" else f"sub:{arquivo.stem}"
    usos: dict = {}
    ordem: list = []
    resultado: dict = {}
    for linha in arquivo.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            ev = json.loads(linha)
        except ValueError:
            continue
        if not isinstance(ev, dict):
            continue
        msg = ev.get("message") if isinstance(ev.get("message"), dict) else {}
        for b in msg.get("content") or [] if isinstance(msg.get("content"), list) else []:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "tool_use" and isinstance(b.get("id"), str) and b["id"] not in usos:
                usos[b["id"]] = (str(b.get("name")), json.dumps(b.get("input"), sort_keys=True), msg.get("model"),
                                 ev.get("timestamp"))
                ordem.append(b["id"])
            elif b.get("type") == "tool_result" and isinstance(b.get("tool_use_id"), str):
                resultado.setdefault(b["tool_use_id"], b)
    out, anterior = [], None  # anterior = (nome, entrada, tipo) do último erro
    for tid in ordem:
        nome, entrada, modelo, quando = usos[tid]
        indevida = int(bool(anterior and anterior[:2] == (nome, entrada) and not ef.TIPOS.get(anterior[2], True)))
        res = resultado.get(tid) or {}
        erro = bool(res.get("is_error"))
        tipo = ef.classificar(nome, res.get("content")) if erro else None
        anterior = (nome, entrada, tipo) if erro else None
        tool, servidor = separar(nome)
        out.append((sessao, fio, _limpo(tid), quando if isinstance(quando, str) else None,
                    _limpo(str(modelo), "desconhecido") if modelo else "desconhecido", tool, servidor,
                    int(erro), tipo, indevida, branch))
    return out


def gravar_sessao(con: sqlite3.Connection, arquivos: list[Path], sessao: str, branch: str = "") -> int:
    n = 0
    with con:
        for arq in arquivos:
            ls = linhas(arq, sessao, branch)
            con.executemany("INSERT OR REPLACE INTO chamadas VALUES (?,?,?,?,?,?,?,?,?,?,?)", ls)
            n += len(ls)
    return n


def piores(con: sqlite3.Connection, por: str, minimo: int = 1, limite: int = 15) -> list[tuple]:
    visao = {"modelo": "falhas_por_modelo", "tool": "falhas_por_tool", "mcp": "falhas_por_mcp"}[por]
    return con.execute(f"SELECT chave, chamadas, erros, taxa, indevidas FROM {visao} WHERE chamadas >= ? "  # noqa: S608
                       "ORDER BY erros DESC, taxa DESC LIMIT ?", (minimo, limite)).fetchall()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--base", type=Path)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("piores")
    p.add_argument("--por", choices=("modelo", "tool", "mcp"), default="tool")
    p.add_argument("--min", type=int, default=1)
    i = sub.add_parser("importar")
    i.add_argument("--transcripts", type=Path, default=Path.home() / ".claude" / "projects")
    q = sub.add_parser("sql", help="consulta só de leitura")
    q.add_argument("consulta")
    a = ap.parse_args(argv)
    con = abrir(a.base or caminho_base())
    if a.cmd == "importar":
        total = 0
        for t in sorted(a.transcripts.glob("*/*.jsonl")):
            sub_dir = t.parent / t.stem / "subagents"
            arqs = [t] + (sorted(sub_dir.glob("*.jsonl")) if sub_dir.is_dir() else [])
            total += gravar_sessao(con, arqs, t.stem)
        print(f"importadas {total} chamadas para {a.base or caminho_base()}")
        return 0
    if a.cmd == "sql":
        con.execute("PRAGMA query_only = ON")
        for linha in con.execute(a.consulta).fetchall():
            print("\t".join("" if v is None else str(v) for v in linha))
        return 0
    print(f"{'chave':<45} {'chamadas':>8} {'erros':>6} {'taxa%':>6} {'indevidas':>9}")
    for chave, ch, er, tx, ind in piores(con, a.por, a.min):
        print(f"{str(chave):<45} {ch:>8} {er or 0:>6} {tx or 0:>6} {ind or 0:>9}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
