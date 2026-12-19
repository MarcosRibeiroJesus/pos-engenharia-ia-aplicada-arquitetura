#!/usr/bin/env python3
"""Hook Stop: registra o uso de tokens da sessão sem ação manual.

Lê o transcript (transcript_path do evento), soma message.usage por modelo sem contar duas
vezes a mesma mensagem e grava harness/uso/<session_id>.json. Um arquivo por sessão, reescrito
a cada parada: sessões em paralelo nunca editam o mesmo arquivo (sem conflito de merge), e a
agregação acontece na leitura.
"""
import json
import os
import subprocess
import sys

for _fluxo in (sys.stdin, sys.stdout, sys.stderr):  # Windows: o evento chega em UTF-8, não na página de código local
    getattr(_fluxo, "reconfigure", lambda **_: None)(encoding="utf-8")
from datetime import datetime, timezone
from pathlib import Path

CAMPOS = {"input_tokens": "input", "cache_creation_input_tokens": "cache_write",
          "cache_read_input_tokens": "cache_read", "output_tokens": "output"}


def somar(transcript: Path) -> dict:
    por_modelo: dict = {}
    vistos: dict = {}
    for linha in transcript.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            ev = json.loads(linha)
        except ValueError:
            continue
        msg = ev.get("message") or {}
        uso, modelo = msg.get("usage"), msg.get("model")
        if not isinstance(uso, dict) or not modelo or modelo == "<synthetic>":
            continue
        vistos[msg.get("id") or ev.get("uuid")] = (modelo, uso)  # a última versão da mensagem vale
    for modelo, uso in vistos.values():
        g = por_modelo.setdefault(modelo, {"requisicoes": 0, **{v: 0 for v in CAMPOS.values()}})
        g["requisicoes"] += 1
        for k, v in CAMPOS.items():
            g[v] += uso.get(k) or 0
    return por_modelo


def branch(raiz: Path) -> str:
    try:
        return subprocess.run(["git", "-C", str(raiz), "branch", "--show-current"], capture_output=True,
                              text=True, timeout=5).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def arquivos_da_sessao(transcript: Path) -> list[Path]:
    """O transcript principal e os dos subagentes, que o Claude Code grava em <sessao>/subagents/*.jsonl.

    Sem os subagentes, o maior gasto (especialistas, revisores) ficava fora do registro (D-058).
    """
    pasta = transcript.parent / transcript.stem / "subagents"
    return [transcript] + (sorted(pasta.glob("*.jsonl")) if pasta.is_dir() else [])


def somar_sessao(transcript: Path) -> dict:
    total: dict = {}
    for arq in arquivos_da_sessao(transcript):
        for modelo, nums in somar(arq).items():
            g = total.setdefault(modelo, {"requisicoes": 0, **{v: 0 for v in CAMPOS.values()}})
            for k, v in nums.items():
                g[k] += v
    return total


def erros_ferramenta(transcript: Path, raiz: Path) -> dict | None:
    """Erros de ferramenta da sessão (D-112), pela mesma leitura dos transcripts. Nunca derruba o hook."""
    try:
        sys.path.insert(0, str(raiz / "harness"))
        import erros_ferramenta as ef
        resumo = ef.observar(arquivos_da_sessao(transcript))
        try:  # base SQLite local com uma linha por chamada (D-115); falha aqui não perde o resumo
            import observabilidade as obs
            con = obs.abrir(obs.caminho_base(raiz))
            obs.gravar_sessao(con, arquivos_da_sessao(transcript), transcript.stem, branch(raiz))
            con.close()
        except Exception:  # noqa: BLE001
            pass
        return resumo
    except Exception:  # noqa: BLE001 - observabilidade não pode quebrar o registro de uso
        return None
    finally:
        if sys.path and sys.path[0] == str(raiz / "harness"):
            sys.path.pop(0)


def registrar(entrada: dict, raiz: Path) -> Path | None:
    transcript = Path(entrada.get("transcript_path") or "")
    sessao = entrada.get("session_id") or transcript.stem
    if not sessao or not transcript.is_file():
        return None
    modelos = somar_sessao(transcript)
    if not modelos:
        return None
    destino = raiz / "harness" / "uso" / f"{sessao}.json"
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text(json.dumps({"sessao": sessao, "branch": branch(raiz),
                                   "atualizado": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                                   "modelos": modelos,
                                   "erros_ferramenta": erros_ferramenta(transcript, raiz)},
                                  ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return destino


def main() -> int:
    from config_harness import desligado  # harness/configuracao.py (menu de configuração)
    if desligado("registrar_uso"):
        return 0
    try:
        entrada = json.load(sys.stdin)
    except ValueError:
        return 0
    raiz = Path(os.environ.get("CLAUDE_PROJECT_DIR") or entrada.get("cwd") or ".")
    try:
        registrar(entrada, raiz)
    except OSError:
        pass  # registro de uso nunca derruba a sessão
    return 0


if __name__ == "__main__":
    sys.exit(main())
