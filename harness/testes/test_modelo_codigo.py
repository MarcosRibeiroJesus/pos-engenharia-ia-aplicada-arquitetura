"""D-094 (decisão do dono): código em modelo econômico; Opus só para plano, segurança e review pedido."""
from __future__ import annotations

from comum import *  # noqa: F401,F403

CATALOGO = json.loads((AQUI / "especialistas.json").read_text(encoding="utf-8"))
NIVEIS = json.loads((AQUI / "agentes.json").read_text(encoding="utf-8"))["tarefas"]


def disparo(tipo: str, modelo: str | None, prompt: str = "Projeto: p\nAprovação do dono: ok\n") -> dict:
    ti = {"subagent_type": tipo, "prompt": prompt}
    if modelo:
        ti["model"] = modelo
    return {"tool_input": ti}


class TestCatalogoDeModelos(unittest.TestCase):
    def test_especialistas_de_codigo_no_catalogo_sao_economicos(self):
        regra = CATALOGO["modelo_codigo"]
        tarefas = set(regra["tarefas"])
        de_codigo = [n for n, e in CATALOGO["especialistas"].items() if tarefas.intersection(e["tarefas"])]
        self.assertIn("engenheiro-claude", de_codigo)
        for nome in de_codigo:
            self.assertIn(CATALOGO["especialistas"][nome]["modelo"], regra["modelos_permitidos"], nome)

    def test_seguranca_plano_e_revisao_continuam_em_opus(self):
        esp = CATALOGO["especialistas"]
        for nome in ("engenheiro-seguranca", "analista-sdd", "revisor-independente"):
            self.assertEqual(esp[nome]["modelo"], "opus", nome)

    def test_nivel_das_tarefas_de_codigo_e_equilibrado(self):
        for t in CATALOGO["modelo_codigo"]["tarefas"]:
            self.assertEqual(NIVEIS[t], "equilibrado", t)
        self.assertEqual(NIVEIS["seguranca"], "maximo")
        self.assertEqual(NIVEIS["analise-sdd"], "maximo")


class TestGateDeModeloNoDisparo(unittest.TestCase):
    def test_opus_em_especialista_de_codigo_e_negado(self):
        for modelo in ("opus", "fable"):
            motivo = gate_delegacao.checar_modelo_codigo(CATALOGO, "engenheiro-claude",
                                                         disparo("engenheiro-claude", modelo)["tool_input"],
                                                         "Projeto: p\nAprovação do dono: ok\n")
            self.assertIsNotNone(motivo, modelo)
            self.assertIn("D-094", motivo)

    def test_sonnet_e_haiku_passam(self):
        for modelo in ("sonnet", "haiku", None):
            ti = disparo("engenheiro-terraform", modelo)["tool_input"]
            self.assertIsNone(gate_delegacao.checar_modelo_codigo(CATALOGO, "engenheiro-terraform", ti, ti["prompt"]), modelo)

    def test_opus_pedido_pelo_dono_passa(self):
        prompt = "Projeto: p\nOpus pedido pelo dono: \"use opus nesta\" no chat em 2026-12-12\n"
        ti = disparo("engenheiro-claude", "opus", prompt)["tool_input"]
        self.assertIsNone(gate_delegacao.checar_modelo_codigo(CATALOGO, "engenheiro-claude", ti, prompt))

    def test_aprovacao_generica_nao_libera_opus(self):
        with tempfile.TemporaryDirectory() as t:
            raiz = Path(t)
            (raiz / "harness").mkdir()
            (raiz / "harness" / "especialistas.json").write_text(json.dumps(CATALOGO), encoding="utf-8")
            (raiz / "harness" / "estado.json").write_text(
                json.dumps({"fases": estado.carregar()["fases"], "projetos": []}), encoding="utf-8")
            motivo = gate_delegacao.decidir(disparo("engenheiro-claude", "opus"), raiz)
            self.assertIsNotNone(motivo)
            self.assertIn("D-094", motivo)

    def test_seguranca_em_opus_passa(self):
        ti = disparo("engenheiro-seguranca", "opus")["tool_input"]
        self.assertIsNone(gate_delegacao.checar_modelo_codigo(CATALOGO, "engenheiro-seguranca", ti, ti["prompt"]))


if __name__ == "__main__":
    unittest.main()
