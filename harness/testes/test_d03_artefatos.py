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


class TestMatrizD03(unittest.TestCase):
    """TH-MAT-01: todo RF/RNF da spec tem linha na matriz com tarefa e teste; `consome` declarado (Art. III)."""

    def test_th_mat_01_matriz_cobre_spec_e_consome(self):
        spec = (SPEC / "spec.md").read_text(encoding="utf-8")
        matriz = (SPEC / "matriz.md").read_text(encoding="utf-8")
        ids = [f"RF-{n:03d}" for n in range(1, 26)] + [f"RNF-{n:03d}" for n in range(1, 8)]
        for rid in ids:
            self.assertRegex(spec, rf"\b{rid}\b", f"{rid} ausente da spec")
            linha = next((l for l in matriz.splitlines() if re.match(rf"\|\s*{rid}\b", l)), None)
            self.assertIsNotNone(linha, f"{rid} sem linha na matriz")
            cols = [c.strip() for c in linha.strip().strip("|").split("|")]
            self.assertGreaterEqual(len(cols), 3, f"{rid}: faltam colunas")
            self.assertRegex(cols[1], r"T\d{3}", f"{rid} sem tarefa")
            self.assertTrue(cols[2], f"{rid} sem teste")
        estado_json = json.loads((AQUI / "estado.json").read_text(encoding="utf-8"))
        proj = next(p for p in estado_json["projetos"] if p["chave"] == CHAVE)
        self.assertEqual(proj.get("consome"), ["00-plataforma-agentes"])


if __name__ == "__main__":
    unittest.main()
