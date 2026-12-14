#!/usr/bin/env python3
"""Auditoria de segurança antes de qualquer PR (D-102): skill `security-audit` da Cloudflare, modo diff review.

  preparar  [--base origin/main] [--out DIR]   monta o pacote de revisão do branch contra a base
  registrar [--out DIR]                        roda o gate da skill na resposta do revisor e grava o resultado
  verificar                                    exit 1 se o HEAD atual não tem auditoria aprovada

Fluxo: `preparar` gera `<OUT>/review-packet.md`; o agente segue o pacote como revisor, só com
ferramentas de leitura, e grava a resposta JSON em `<OUT>/review-output.txt`; `registrar` roda o
`gate.cjs` e grava o resultado no diretório do git (fora do repositório). O hook
`.claude/hooks/gate_entrega.py` nega `gh pr create`/`gh pr ready` sem auditoria aprovada do HEAD.

A skill usada é a cópia da base (o `main`), não a do branch: uma mudança não desliga a própria revisão
(DIFF-REVIEW.md da skill). Se a base ainda não tem a skill, usa a cópia do branch e avisa.
"""
from __future__ import annotations

import argparse
import io
import json
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
SKILL = ".claude/skills/security-audit"
MARCA = "harness-auditoria-seguranca.json"
# Caminho fixo do modelo de ameaças do repositório (escrito pelo dono). Sem ele, o build-packet.cjs pegaria
# o primeiro arquivo com nome de modelo de ameaças, que é o THREAT-MODEL.md da própria skill (só o formato).
MODELO_AMEACAS = "docs/seguranca/THREAT-MODEL.md"
SEM_CODIGO = 10  # build-packet.cjs: a mudança só tem docs, testes, lockfiles, gerados ou binários
APROVADO = (0, SEM_CODIGO)
ALVO = "origin/main"  # o PR mira o main: a revisão tem de cobrir todo commit do branch que não está nele


def git(raiz: Path, *args: str, check: bool = True) -> str:
    r = subprocess.run(["git", *args], cwd=raiz, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout.strip() if r.returncode == 0 else ""


def head(raiz: Path) -> str:
    return git(raiz, "rev-parse", "HEAD")


def marca(raiz: Path) -> Path:
    return Path(git(raiz, "rev-parse", "--absolute-git-dir")) / MARCA


def saida_padrao(raiz: Path) -> Path:
    return Path(tempfile.gettempdir()) / f"security-audit-{head(raiz)[:12]}"


def skill_da_base(raiz: Path, base: str, out: Path) -> tuple[Path, str]:
    """Extrai a skill da base para `out/skill`. Sem a skill na base, usa a cópia do branch."""
    destino = out / "skill"
    if subprocess.run(["git", "cat-file", "-e", f"{base}:{SKILL}/SKILL.md"], cwd=raiz,
                      capture_output=True).returncode != 0:
        return RAIZ / SKILL, f"aviso: {base} ainda não tem a skill; usando a cópia do branch"
    dados = subprocess.run(["git", "archive", "--format=tar", base, SKILL], cwd=raiz,
                           capture_output=True, check=True).stdout
    with tarfile.open(fileobj=io.BytesIO(dados)) as tar:
        tar.extractall(out / "base", filter="data")
    return out / "base" / SKILL, f"skill da base {base}"


def gravar(raiz: Path, sha: str, base: str, status: int, out: Path) -> dict:
    inicio = git(raiz, "merge-base", base, sha, check=False)  # o diff review revisa de inicio até o HEAD
    registro = {"head": sha, "base": base, "inicio": inicio, "status": status,
                "aprovado": status in APROVADO, "out": str(out)}
    marca(raiz).write_text(json.dumps(registro, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return registro


def motivo_bloqueio(raiz: Path, alvo: str = ALVO) -> str | None:
    """None se o HEAD atual tem auditoria aprovada; senão, o motivo (usado pelo hook e por `verificar`)."""
    como = ("Rode `python3 harness/auditoria_seguranca.py preparar`, siga o pacote como revisor e rode "
            "`registrar` (regra `.claude/rules/security-audit.md`, D-102).")
    try:
        arq, atual = marca(raiz), head(raiz)
    except (RuntimeError, OSError):  # falha fechada: sem repositório não há como provar a auditoria
        return "PR bloqueado: não achei o repositório git para conferir a auditoria de segurança. " + como
    if not arq.exists():
        return "PR bloqueado: este branch não passou pela skill security-audit da Cloudflare. " + como
    try:
        registro = json.loads(arq.read_text(encoding="utf-8"))
    except ValueError:
        return "PR bloqueado: registro da auditoria de segurança ilegível. " + como
    if registro.get("head") != atual:
        return (f"PR bloqueado: a auditoria de segurança foi do commit {str(registro.get('head'))[:12]}, "
                f"mas o HEAD é {atual[:12]}. Audite de novo. " + como)
    inicio = registro.get("inicio") or ""
    if not inicio or subprocess.run(["git", "merge-base", "--is-ancestor", inicio, alvo], cwd=raiz,
                                    capture_output=True).returncode != 0:
        return (f"PR bloqueado: a auditoria não cobriu todos os commits do branch que não estão em {alvo} "
                f"(base usada: {registro.get('base')}). Audite contra {alvo}. " + como)
    if not registro.get("aprovado"):
        return (f"PR bloqueado: a auditoria de segurança do HEAD não passou (status {registro.get('status')} do "
                f"gate.cjs; comentário em {registro.get('out')}/review-comment.md). Corrija os achados, comite e "
                "audite de novo. " + como)
    return None


def preparar(raiz: Path, base: str, out: Path) -> int:
    out.mkdir(parents=True, exist_ok=True)
    skill, origem = skill_da_base(raiz, base, out)
    print(origem)
    r = subprocess.run(["node", str(skill / "diff-review/build-packet.cjs"), "--base", base, "--head", "HEAD",
                        "--threat-model", MODELO_AMEACAS,
                        "--out", str(out / "review-packet.md"), "--meta", str(out / "review-meta.json")],
                       cwd=raiz, text=True)
    (out / "skill-dir").write_text(str(skill), encoding="utf-8")
    if r.returncode == SEM_CODIGO:
        gravar(raiz, head(raiz), base, SEM_CODIGO, out)
        print("Sem código para revisar (só docs, testes, lockfiles ou gerados): auditoria registrada como aprovada.")
        return 0
    if r.returncode != 0:
        return r.returncode
    print(f"\nPróximo passo: siga {out}/review-packet.md como revisor, só com leitura e busca de arquivos "
          f"(sem shell, escrita ou rede). Grave a resposta JSON em {out}/review-output.txt e rode:\n"
          f"  python3 harness/auditoria_seguranca.py registrar --out {out}")
    return 0


def registrar(raiz: Path, out: Path) -> int:
    meta = json.loads((out / "review-meta.json").read_text(encoding="utf-8"))
    sha = ((meta.get("head") or {}).get("sha")) or ""
    if sha != head(raiz):
        print(f"O pacote é do commit {sha[:12]}, mas o HEAD é {head(raiz)[:12]}: rode `preparar` de novo.")
        return 2
    skill = Path((out / "skill-dir").read_text(encoding="utf-8").strip())
    r = subprocess.run(["node", str(skill / "diff-review/gate.cjs"), "--input", str(out / "review-output.txt"),
                        "--meta", str(out / "review-meta.json"), "--repo", str(raiz),
                        "--markdown", str(out / "review-comment.md"), "--json", str(out / "review-result.json")],
                       cwd=raiz, text=True)
    base = ((meta.get("base") or {}).get("sha")) or ""
    registro = gravar(raiz, sha, base, r.returncode, out)
    print(f"\nAuditoria {'aprovada' if registro['aprovado'] else 'reprovada'} (status {r.returncode}). "
          f"Comentário para o PR: {out}/review-comment.md")
    return 0 if registro["aprovado"] else 1


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    pp = sub.add_parser("preparar")
    pp.add_argument("--base", default=ALVO)
    pp.add_argument("--out", type=Path)
    pr = sub.add_parser("registrar")
    pr.add_argument("--out", type=Path)
    sub.add_parser("verificar")
    a = p.parse_args(argv)
    raiz = Path(git(Path.cwd(), "rev-parse", "--show-toplevel"))
    if a.cmd == "verificar":
        motivo = motivo_bloqueio(raiz)
        print(motivo or "Auditoria de segurança aprovada para o HEAD.")
        return 1 if motivo else 0
    out = a.out or saida_padrao(raiz)
    return preparar(raiz, a.base, out) if a.cmd == "preparar" else registrar(raiz, out)


if __name__ == "__main__":
    sys.exit(main())
