"""Painel de economia do harness: cada peça com fonte declarada e conta conferível."""
from __future__ import annotations

from comum import *  # noqa: F401,F403

sys.path.insert(0, str(AQUI))
import economia as eco  # noqa: E402


def _sessao(modelos, indevidas=0):
    return {"sessao": "s", "modelos": modelos, "erros_ferramenta": {"retentativas_indevidas": indevidas}}


class TestPainelEconomia(unittest.TestCase):
    def test_cache_de_prompt_medido_com_premio_da_escrita(self):
        r = eco.calcular([_sessao({"claude-opus-5-5": {"requisicoes": 2, "input": 0, "cache_write": 1_000_000,
                                                       "cache_read": 10_000_000, "output": 0}})], [])
        cache = r["pecas"][0]
        self.assertEqual((cache["peca"], cache["fonte"]), ("Cache de prompt", "medido"))
        # 10M lidos × (4 − 0,20) − 1M escritos × (5 − 4) = 38 − 1 = 37
        self.assertAlmostEqual(cache["usd"], 37.0)
        self.assertAlmostEqual(r["gasto_usd"], 5.0 + 2.0)

    def test_modelo_por_tarefa_e_estimativa_contra_opus(self):
        r = eco.calcular([_sessao({"claude-sonnet-5-5": {"input": 1_000_000, "output": 1_000_000}})], [])
        m = next(p for p in r["pecas"] if p["decisao"] == "D-058" and p["fonte"] == "estimativa")
        self.assertAlmostEqual(m["usd"], (4 + 20) - (2 + 10))

    def test_cache_de_testes_e_nao_medido_sem_numero(self):
        r = eco.calcular([], [])
        ct = next(p for p in r["pecas"] if p["decisao"] == "D-111")
        self.assertEqual((ct["fonte"], ct["tokens"], ct["usd"]), ("nao-medido", None, None))
        r = eco.calcular([], [{"peca": "cache-testes", "acertos": 3, "segundos": 30, "bytes_omitidos": 4000}])
        ct = next(p for p in r["pecas"] if p["decisao"] == "D-111")
        self.assertEqual((ct["fonte"], ct["tokens"]), ("estimativa", 1000))

    def test_nao_medido_nunca_tem_numero_e_pagina_sai(self):
        r = eco.calcular([_sessao({"claude-haiku-5-5": {"input": 10}}, indevidas=2)], [])
        for p in r["pecas"]:
            if p["fonte"] == "nao-medido":
                self.assertIsNone(p["usd"], p["peca"])
        self.assertEqual(r["retentativas_indevidas"], 2)
        self.assertIn("Economia do harness", eco.pagina(r))

    def test_acerto_do_cache_de_testes_fica_registrado(self):
        import cache_testes as ct
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            ct.registrar_acerto(raiz, {"duracao_s": 12.5, "bytes_omitidos": 800}, 1_800_000_000)
            ct.registrar_acerto(raiz, {"duracao_s": 2.5, "bytes_omitidos": 200}, 1_800_000_000)
            arqs = list((raiz / "harness" / "uso" / "economia").glob("cache-testes-*.json"))
            self.assertEqual(len(arqs), 1)
            d = json.loads(arqs[0].read_text())
        self.assertEqual((d["acertos"], d["segundos"], d["bytes_omitidos"]), (2, 15.0, 1000))

    def test_registro_malformado_ou_symlink_nao_derruba_nem_escreve_fora(self):
        import cache_testes as ct
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as fora:
            raiz = Path(tmp)
            alvo = Path(fora) / "settings.json"
            alvo.write_text('{"meu": "config"}')
            base = raiz / "harness" / "uso"
            base.mkdir(parents=True)
            (base / "economia").symlink_to(fora, target_is_directory=True)
            ct.registrar_acerto(raiz, {"duracao_s": 1}, 1_800_000_000)
            self.assertEqual(alvo.read_text(), '{"meu": "config"}')
            (base / "economia").unlink()
            (base / "economia").mkdir()
            ct.registrar_acerto(raiz, {"duracao_s": 1}, 1_800_000_000)
            arq = next((base / "economia").glob("*.json"))
            arq.write_text("[]")
            ct.registrar_acerto(raiz, {"duracao_s": float("inf")}, 1_800_000_000)  # não levanta
            self.assertEqual(json.loads(arq.read_text())["acertos"], 1)
            arq.unlink()
            arq.symlink_to(alvo)
            ct.registrar_acerto(raiz, {"duracao_s": 1}, 1_800_000_000)
            self.assertEqual(alvo.read_text(), '{"meu": "config"}')
        r = eco.calcular([{"modelos": {"claude-opus-5-5": {"input": "x", "output": float("inf")}, "y": []}}],
                         [{"peca": "cache-testes", "acertos": "muitos"}])
        self.assertEqual(r["gasto_usd"], 0.0)
