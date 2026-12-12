"""Artefatos da D03 (MCP de regras do CDB): ADRs e azure.md no novo local, links e hash do plano (T001)."""
from __future__ import annotations

import hashlib
import re

from comum import *  # noqa: F401,F403

RAIZ = AQUI.parent
CHAVE = "03-mcp-regras-cdb"
SPEC = RAIZ / "specs" / CHAVE
M = RAIZ / "modulos" / "03-mcp" / "arquitetura"
LINK = re.compile(r"\]\(((?:adr/|azure\.md)[^)\s#]*)")


class TestArtefatosD03(unittest.TestCase):
    """ADRs 0001 a 0006 e a comparativa Azure ficam em modulos/03-mcp/arquitetura/ (Art. I, Art. VII)."""

    def test_adrs_e_azure_no_novo_local(self):
        for n in range(1, 7):
            achados = list((M / "adr").glob(f"{n:04d}-*.md"))
            self.assertEqual(len(achados), 1, f"ADR {n:04d} deveria estar em {M / 'adr'}")
        self.assertTrue((M / "docs" / "azure.md").is_file(), "docs/azure.md ausente no novo local")

    def test_links_relativos_de_spec_e_plan_resolvem(self):
        for arq in ("spec.md", "plan.md"):
            texto = (SPEC / arq).read_text(encoding="utf-8")
            links = LINK.findall(texto)
            if arq == "plan.md":
                self.assertTrue(links, "plan.md sem links adr/ ou azure.md (teste sem alvo)")
            for link in links:
                self.assertTrue((SPEC / link).is_file(), f"{arq} aponta para {link}, que não resolve")

    def test_hash_do_plano_igual_ao_aprovado(self):
        estado_json = json.loads((AQUI / "estado.json").read_text(encoding="utf-8"))
        proj = next(p for p in estado_json["projetos"] if p["chave"] == CHAVE)
        esperado = proj["plano_aprovado"]["sha256"]
        real = hashlib.sha256((SPEC / "plan.md").read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        self.assertEqual(real, esperado, "plan.md mudou depois da aprovação (D-033)")


if __name__ == "__main__":
    unittest.main()
