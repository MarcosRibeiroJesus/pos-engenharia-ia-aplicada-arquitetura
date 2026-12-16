"""Agente, modelo e conexão por papel, escolhidos pelo cliente (D-105 a D-109)."""
from __future__ import annotations

import copy

from comum import *  # noqa: F401,F403

sys.path.insert(0, str(AQUI))
import config_agentes as ca  # noqa: E402

CAT = json.loads((AQUI / "especialistas.json").read_text(encoding="utf-8"))
AG = json.loads((AQUI / "agentes.json").read_text(encoding="utf-8"))
CFG = json.loads((AQUI / "harness.config.json").read_text(encoding="utf-8"))


def cfg(**papeis):
    c = copy.deepcopy(CFG)
    c["papeis"] = papeis
    return c


class TestConfigDoCliente(unittest.TestCase):
    def test_config_do_repositorio_valida(self):
        self.assertEqual(ca.validar(CFG, CAT, AG), [])

    def test_papel_sem_entrada_usa_modelo_padrao_documentado(self):
        r = ca.resolver(CFG, CAT, "operador-harness")
        self.assertEqual((r["modelo"], r["agente"], r["conexao"], r["max_turnos"]), ("haiku", "claude-code", "cli", 30))

    def test_cliente_troca_modelo_e_conexao_do_papel(self):
        c = cfg(**{"revisor-independente": {"modelo": "sonnet", "conexao": "bedrock", "teto_usd_execucao": 2}})
        self.assertEqual(ca.validar(c, CAT, AG), [])
        r = ca.resolver(c, CAT, "revisor-independente")
        self.assertEqual((r["modelo"], r["conexao"], r["teto_usd_execucao"]), ("sonnet", "bedrock", 2))

    def test_conexao_que_cobra_por_uso_exige_teto(self):
        erros = ca.validar(cfg(pesquisador={"conexao": "api-key"}), CAT, AG)
        self.assertTrue(any("teto_usd_execucao" in e for e in erros), erros)

    def test_conexao_do_sdk_so_para_claude_code(self):
        c = cfg(pesquisador={"agente": "copilot", "conexao": "api-key", "teto_usd_execucao": 1})
        self.assertTrue(any("só vale para o agente claude-code" in e for e in ca.validar(c, CAT, AG)))

    def test_rejeita_segredo_no_arquivo(self):
        for papeis in ({"pesquisador": {"api_key": "x"}}, {"pesquisador": {"agente": "sk-ant-abc"}}):
            self.assertTrue(any("segredo" in e or "credencial" in e for e in ca.validar(cfg(**papeis), CAT, AG)), papeis)

    def test_rejeita_valores_fora_do_permitido(self):
        ruins = {"modelo": "gpt", "conexao": "assinatura-claude-ai", "modo_permissao": "bypassPermissions", "max_turnos": 0}
        for k, v in ruins.items():
            self.assertTrue(ca.validar(cfg(pesquisador={k: v}), CAT, AG), k)

    def test_rejeita_papel_desconhecido_e_modelo_no_padrao(self):
        self.assertTrue(ca.validar(cfg(fantasma={}), CAT, AG))
        c = copy.deepcopy(CFG)
        c["padrao"]["modelo"] = "opus"
        self.assertTrue(ca.validar(c, CAT, AG))


class TestLimitesPorPapel(unittest.TestCase):
    """D-108: menor privilégio por papel, com teto de turnos e ações perigosas negadas a todos."""

    def test_acoes_perigosas_negadas_a_todo_especialista(self):
        negadas = set(CAT["comum"]["disallowedTools"])
        for regra in ("Agent", "Bash(git push --force:*)", "Bash(git push -f:*)", "Bash(gh pr merge:*)"):
            self.assertIn(regra, negadas)

    def test_agentes_gerados_tem_teto_de_turnos(self):
        for nome, e in CAT["especialistas"].items():
            texto = (AQUI.parent / ".claude" / "agents" / f"{nome}.md").read_text(encoding="utf-8")
            self.assertIn(f"\nmaxTurns: {e.get('max_turnos', CAT['comum']['max_turnos'])}\n", texto, nome)
            self.assertIn("  - Bash(gh pr merge:*)\n", texto, nome)
            self.assertTrue(1 <= e.get("max_turnos", CAT["comum"]["max_turnos"]) <= 200, nome)

    def test_regra_documentada_para_os_agentes(self):
        regra = (AQUI.parent / ".claude" / "rules" / "agent-sdk.md").read_text(encoding="utf-8")
        for termo in ("harness.config.json", "config_agentes.py validar", "D-106", "D-107", "D-108", "D-109"):
            self.assertIn(termo, regra)
