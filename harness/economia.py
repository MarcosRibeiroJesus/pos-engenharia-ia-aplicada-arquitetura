"""Painel de economia do harness: onde cada peça e configuração economiza tokens e dólares.

Lê só o que já é registrado (harness/uso/<sessao>.json do hook de uso, harness/uso/economia/ do cache
de testes e, se houver, o `rtk gain`). Cada linha diz como foi medida:
  medido      conta direta sobre o registro (ex.: tokens lidos do cache vezes a diferença de preço);
  estimativa  contrafactual declarado (ex.: "se tudo fosse Opus"); o número vem de dado medido, a hipótese não;
  nao-medido  a peça economiza, mas ainda não há sinal para medir; nunca se inventa número.
Dólares são o equivalente em preço de API (a assinatura cobra valor fixo): servem para comparar peças.

Uso:  python3 harness/economia.py relatorio [--json]
      python3 harness/economia.py painel        # gera docs/uso/economia-harness.html
"""
from __future__ import annotations

import argparse
import html
import json
import shutil
import subprocess
from pathlib import Path

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parent

# US$ por 1M de tokens, preço de API da Anthropic. Fonte: referência oficial de modelos e de prompt caching
# (cache da skill claude-api de 2026-11-03): escrita no cache 1,25x (5 min) e 2x (1 h) da entrada.
PRECOS = {
    "fable": {"input": 8.0, "cache_write": 10.0, "cache_read": 0.20, "output": 40.0},
    "opus": {"input": 4.0, "cache_write": 5.0, "cache_read": 0.20, "output": 20.0},
    "sonnet": {"input": 2.0, "cache_write": 2.5, "cache_read": 0.10, "output": 10.0},
    "haiku": {"input": 0.10, "cache_write": 0.125, "cache_read": 0.01, "output": 0.50},
}
FONTE_PRECOS = "preço de API da Anthropic (referência oficial, 2026-11-03)"
BYTES_POR_TOKEN = 4  # aproximação usual para texto; marcada como estimativa onde é usada


def familia(modelo: str) -> str | None:
    m = modelo.lower()
    return next((f for f in PRECOS if f in m), None)


def _n(v) -> float:
    """Número finito e não negativo vindo de registro commitado (dado de terceiros); o resto vale 0."""
    import math
    return float(v) if isinstance(v, (int, float)) and math.isfinite(v) and v >= 0 else 0.0


def custo(f: str, nums: dict) -> float:
    p = PRECOS[f]
    return sum(nums.get(k, 0) * p[k] for k in p) / 1e6


def ler_sessoes(pasta: Path) -> list[dict]:
    out = []
    for p in sorted(pasta.glob("*.json")):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(d, dict) and isinstance(d.get("modelos"), dict):
            d["modelos"] = {m: n for m, n in d["modelos"].items() if isinstance(n, dict)}
            if not isinstance(d.get("erros_ferramenta"), dict):
                d.pop("erros_ferramenta", None)
            out.append(d)
    return out


def ler_economia(pasta: Path) -> list[dict]:
    out = []
    for p in sorted(pasta.glob("*.json")) if pasta.is_dir() else []:
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(d, dict):
            out.append(d)
    return out


def _rtk() -> dict | None:
    if not shutil.which("rtk"):
        return None
    try:
        r = subprocess.run(["rtk", "gain", "--format", "json"], capture_output=True, text=True, timeout=10)
        d = json.loads(r.stdout) if r.returncode == 0 else None
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return None
    if not isinstance(d, dict):
        return None
    tokens = d.get("tokens_saved") or (d.get("summary") or {}).get("total_saved")
    return {"tokens": int(tokens)} if isinstance(tokens, (int, float)) else None


def calcular(sessoes: list[dict], economia: list[dict], rtk: dict | None = None) -> dict:
    por_familia: dict = {}
    for s in sessoes:
        for modelo, nums in s["modelos"].items():
            f = familia(modelo)
            if not f:
                continue
            g = por_familia.setdefault(f, {k: 0 for k in ("requisicoes", "input", "cache_write", "cache_read", "output")})
            for k in g:
                g[k] += int(_n(nums.get(k)))
    gasto = sum(custo(f, n) for f, n in por_familia.items())
    pecas = []

    # 1. Cache de prompt (D-110): leitura a preço de cache em vez de entrada, menos o prêmio pago na escrita.
    lido = sum(n["cache_read"] for n in por_familia.values())
    escrito = sum(n["cache_write"] for n in por_familia.values())
    usd_cache = sum((n["cache_read"] * (PRECOS[f]["input"] - PRECOS[f]["cache_read"])
                     - n["cache_write"] * (PRECOS[f]["cache_write"] - PRECOS[f]["input"])) / 1e6
                    for f, n in por_familia.items())
    entrada_total = lido + escrito + sum(n["input"] for n in por_familia.values())
    pecas.append({"peca": "Cache de prompt", "decisao": "D-110", "fonte": "medido",
                  "tokens": lido, "usd": usd_cache,
                  "como": f"{lido:,} tokens relidos do cache ({100 * lido / entrada_total:.0f}% da entrada) a preço de cache, "
                          "menos o prêmio pago nas escritas" if entrada_total else "sem registro"})

    # 2. Modelo por tarefa (D-058, D-094): o que Sonnet e Haiku custaram contra o mesmo trabalho em Opus.
    baratos = {f: n for f, n in por_familia.items() if f in ("sonnet", "haiku")}
    usd_modelo = sum(custo("opus", n) - custo(f, n) for f, n in baratos.items())
    tok_baratos = sum(n["input"] + n["cache_write"] + n["cache_read"] + n["output"] for n in baratos.values())
    pecas.append({"peca": "Modelo por tarefa (Sonnet e Haiku no mecânico)", "decisao": "D-058", "fonte": "estimativa",
                  "tokens": tok_baratos, "usd": usd_modelo,
                  "como": "tokens medidos em Sonnet e Haiku, comparados ao mesmo volume em Opus (hipótese: o trabalho "
                          "teria ido para Opus)"})

    # 3. Cache de resultado de testes (D-111): acertos registrados pelo próprio cache.
    ct = [e for e in economia if e.get("peca") == "cache-testes"]
    acertos = sum(int(_n(e.get("acertos"))) for e in ct)
    seg = sum(_n(e.get("segundos")) for e in ct)
    tok_ct = int(sum(_n(e.get("bytes_omitidos")) for e in ct)) // BYTES_POR_TOKEN
    pecas.append({"peca": "Cache de resultado de testes", "decisao": "D-111",
                  "fonte": "estimativa" if acertos else "nao-medido",
                  "tokens": tok_ct if acertos else None,
                  "usd": tok_ct * PRECOS["opus"]["input"] / 1e6 if acertos else None,
                  "como": (f"{acertos} acerto(s), {seg:.0f} s de teste poupados; saída omitida do contexto convertida "
                           f"a {BYTES_POR_TOKEN} bytes por token, a preço de entrada do Opus") if acertos
                          else "nenhum acerto registrado ainda"})

    # 4. rtk (D-067): saída compacta dos comandos.
    pecas.append({"peca": "Saída compacta do Bash (rtk)", "decisao": "D-067",
                  "fonte": "medido" if rtk else "nao-medido",
                  "tokens": rtk["tokens"] if rtk else None,
                  "usd": rtk["tokens"] * PRECOS["opus"]["input"] / 1e6 if rtk else None,
                  "como": "contagem do próprio rtk (`rtk gain`), a preço de entrada do Opus" if rtk
                          else "rtk não instalado nesta máquina ou sem estatística; rode `rtk gain` onde ele roda"})

    # 5. Peças que economizam sem sinal de medição ainda.
    for peca, dec, como in (
        ("Memória injetada só no que mudou", "D-058", "o hook injeta o diff do DECISOES.md, não o arquivo; falta medir o tamanho evitado"),
        ("Grafo de decisões sob demanda", "D-103", "consulta ao pos-grafo no lugar de ler o HISTORICO.md inteiro; falta contar as consultas"),
        ("Evals sobre gravações", "D-113", "gate sem chamar modelo em todo PR; falta contar as rodadas reais evitadas"),
    ):
        pecas.append({"peca": peca, "decisao": dec, "fonte": "nao-medido", "tokens": None, "usd": None, "como": como})

    # Perda observada: retentativas indevidas (D-112), contadas, sem preço por chamada ainda.
    indevidas = sum(int(_n((s.get("erros_ferramenta") or {}).get("retentativas_indevidas"))) for s in sessoes)
    return {"sessoes": len(sessoes), "gasto_usd": gasto, "por_familia": por_familia, "pecas": pecas,
            "economia_medida_usd": sum(p["usd"] for p in pecas if p["fonte"] == "medido" and p["usd"]),
            "economia_estimada_usd": sum(p["usd"] for p in pecas if p["fonte"] == "estimativa" and p["usd"]),
            "retentativas_indevidas": indevidas, "fonte_precos": FONTE_PRECOS}


def _usd(v) -> str:
    return "—" if v is None else f"US$ {v:,.2f}"


def _tok(v) -> str:
    return "—" if v is None else f"{v:,}"


def texto(r: dict) -> str:
    linhas = [f"Sessões registradas: {r['sessoes']} · gasto equivalente em API: {_usd(r['gasto_usd'])}",
              f"Economia medida: {_usd(r['economia_medida_usd'])} · estimada: {_usd(r['economia_estimada_usd'])}", ""]
    for p in r["pecas"]:
        linhas.append(f"[{p['fonte']:>10}] {p['peca']} ({p['decisao']}): {_tok(p['tokens'])} tokens · {_usd(p['usd'])}")
        linhas.append(f"             {p['como']}")
    linhas.append(f"\nRetentativas indevidas (perda, D-112): {r['retentativas_indevidas']}")
    linhas.append(f"Preços: {r['fonte_precos']}. Dólar é equivalente de API; a assinatura cobra valor fixo.")
    return "\n".join(linhas)


def pagina(r: dict) -> str:
    maior = max([p["usd"] for p in r["pecas"] if p["usd"]] or [1])
    linhas = "".join(
        f"<tr><td>{html.escape(p['peca'])}</td><td>{p['decisao']}</td><td class='f-{p['fonte']}'>{p['fonte']}</td>"
        f"<td class='n'>{_tok(p['tokens'])}</td><td class='n'>{_usd(p['usd'])}</td>"
        f"<td><div class='barra' style='width:{0 if not p['usd'] else max(2, 100 * p['usd'] / maior):.0f}%'></div></td>"
        f"<td class='como'>{html.escape(p['como'])}</td></tr>" for p in r["pecas"])
    fam = "".join(f"<tr><td>{f}</td><td class='n'>{n['requisicoes']:,}</td><td class='n'>{n['cache_read']:,}</td>"
                  f"<td class='n'>{_usd(custo(f, n))}</td></tr>" for f, n in sorted(r["por_familia"].items()))
    return f"""<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Economia do harness</title>
<style>
body{{background:#111;color:#e6e6e6;font:15px/1.5 system-ui,sans-serif;max-width:1100px;margin:2rem auto;padding:0 1rem}}
h1{{font-size:1.6rem}} .tiles{{display:flex;gap:1rem;flex-wrap:wrap;margin:1rem 0}}
.tile{{background:#1c1c1c;border:1px solid #333;border-radius:8px;padding:.8rem 1rem;min-width:200px}}
.tile span{{display:block;color:#aaa;font-size:.85rem}} .tile b{{font-size:1.3rem}}
table{{border-collapse:collapse;width:100%;margin:1rem 0}} td,th{{border-bottom:1px solid #2a2a2a;padding:.45rem;vertical-align:top;text-align:left}}
.n{{text-align:right;white-space:nowrap}} .como{{color:#aaa;font-size:.85rem}}
.barra{{background:#4caf7a;height:.8rem;border-radius:3px}} .f-medido{{color:#4caf7a}} .f-estimativa{{color:#e0b04c}} .f-nao-medido{{color:#888}}
</style></head><body>
<h1>Economia do harness: onde cada peça economiza</h1>
<div class="tiles">
<div class="tile"><span>Gasto equivalente em API</span><b>{_usd(r['gasto_usd'])}</b></div>
<div class="tile"><span>Economia medida</span><b>{_usd(r['economia_medida_usd'])}</b></div>
<div class="tile"><span>Economia estimada</span><b>{_usd(r['economia_estimada_usd'])}</b></div>
<div class="tile"><span>Retentativas indevidas (perda)</span><b>{r['retentativas_indevidas']}</b></div>
</div>
<table><tr><th>Peça</th><th>Decisão</th><th>Fonte</th><th class="n">Tokens</th><th class="n">US$</th><th></th><th>Como foi calculado</th></tr>{linhas}</table>
<h2>Gasto por família de modelo</h2>
<table><tr><th>Família</th><th class="n">Requisições</th><th class="n">Lidos do cache</th><th class="n">Custo equivalente</th></tr>{fam}</table>
<p class="como">{r['sessoes']} sessões em harness/uso/. Preços: {html.escape(r['fonte_precos'])}. Dólar é o equivalente em preço de API;
a assinatura cobra valor fixo, então o número serve para comparar peças, não é fatura. "Medido" é conta direta sobre o registro;
"estimativa" declara a hipótese; "não medido" nunca recebe número.</p>
</body></html>
"""


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    rel = sub.add_parser("relatorio")
    rel.add_argument("--json", action="store_true")
    pai = sub.add_parser("painel")
    pai.add_argument("--saida", type=Path, default=RAIZ / "docs" / "uso" / "economia-harness.html")
    a = ap.parse_args(argv)
    r = calcular(ler_sessoes(AQUI / "uso"), ler_economia(AQUI / "uso" / "economia"), _rtk())
    if a.cmd == "painel":
        a.saida.parent.mkdir(parents=True, exist_ok=True)
        a.saida.write_text(pagina(r), encoding="utf-8")
        print(f"painel: {a.saida}")
        return 0
    print(json.dumps(r, ensure_ascii=False, indent=2) if a.json else texto(r))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
