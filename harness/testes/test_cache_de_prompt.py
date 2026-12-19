"""Cache de prompt: prefixo estável e TTL por papel (D-110)."""
from __future__ import annotations

from comum import *  # noqa: F401,F403

RAIZ = AQUI.parent
CAT = json.loads((AQUI / "especialistas.json").read_text(encoding="utf-8"))


def _frontmatter(texto: str) -> str:
    return texto.split("---", 2)[1] if texto.startswith("---") else ""


class TestCacheDePrompt(unittest.TestCase):
    def test_skill_com_modelo_roda_em_fork(self):
        """Sem fork, a skill troca o modelo da conversa principal e a próxima requisição relê tudo sem cache."""
        arquivos = list((RAIZ / ".claude" / "skills").glob("*/SKILL.md")) + list((RAIZ / ".claude" / "commands").glob("*.md"))
        for arq in arquivos:
            fm = _frontmatter(arq.read_text(encoding="utf-8"))
            if re.search(r"^model:", fm, re.M):
                self.assertRegex(fm, r"(?m)^context:\s*fork\b", arq)

    def test_settings_nao_desliga_nem_encurta_o_cache(self):
        cfg = json.loads((RAIZ / ".claude" / "settings.json").read_text(encoding="utf-8"))
        for nome in cfg.get("env", {}):
            self.assertFalse(nome.startswith("DISABLE_PROMPT_CACHING"), nome)
            self.assertNotEqual(nome, "FORCE_PROMPT_CACHING_5M")

    def test_ttl_por_papel_valido_e_gerado(self):
        com_ttl = {n: e["cache_ttl"] for n, e in CAT["especialistas"].items() if "cache_ttl" in e}
        self.assertTrue({"engenheiro-terraform", "testador-integracao"} <= set(com_ttl))
        for nome, e in CAT["especialistas"].items():
            texto = (RAIZ / ".claude" / "agents" / f"{nome}.md").read_text(encoding="utf-8")
            fm = _frontmatter(texto)
            if nome in com_ttl:
                self.assertIn(com_ttl[nome], ("5m", "1h"), nome)
                self.assertIn(f"experimental:\n  cacheTtl: {com_ttl[nome]}\n", fm, nome)
            else:
                self.assertNotIn("cacheTtl", fm, nome)

    def test_painel_mostra_acerto_do_cache(self):
        sys.path.insert(0, str(RAIZ / "scripts" / "uso"))
        import uso  # noqa: E402
        self.assertEqual(uso.acerto_cache({"input": 10, "cache_read": 80, "cache_write": 10}), "80%")
        self.assertEqual(uso.acerto_cache({"input": 0, "cache_read": 0, "cache_write": 0}), "sem medição")
        self.assertIn("Acerto do cache", uso.tiles([{n: 0 for n in uso.NUMEROS} | {"fonte": "medido", "input": 1}]))

    def test_regra_documentada(self):
        self.assertIn("D-110", (RAIZ / "AGENTS.md").read_text(encoding="utf-8"))
        self.assertIn("D-110", (RAIZ / ".claude" / "skills" / "economia-de-tokens" / "SKILL.md").read_text(encoding="utf-8"))
        regra = (RAIZ / ".claude" / "rules" / "cache-de-prompt.md").read_text(encoding="utf-8")
        for termo in ("context: fork", "cache_ttl", "DISABLE_PROMPT_CACHING", "sdd-harness"):
            self.assertIn(termo, regra)
