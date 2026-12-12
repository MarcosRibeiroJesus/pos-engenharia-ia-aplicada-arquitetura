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


# TH-PLAT-01 (RF-022): implementação independente da do Vitest (T012), para a regra não depender de um só
# verificador. O literal do ARN é montado em partes para este arquivo não casar consigo mesmo.
ARN_BEDROCK = re.compile(r"arn:aws:" + r"bedrock")
RECURSO_AGENTCORE = re.compile(r'^\s*resource\s+"(aws_bedrockagentcore_[a-z0-9_]+)"', re.MULTILINE)
EXTENSOES_CODIGO = {".tf", ".tfvars", ".hcl", ".ts", ".js", ".mjs", ".cjs", ".json", ".py", ".yml", ".yaml"}
PASTAS_IGNORADAS = {"node_modules", ".terraform", "fixtures", "gravacoes", "dist"}
FIXTURES_PLAT = M / "tests" / "infra" / "fixtures" / "codigo"


def violacoes_plat(raiz):
    """Lista (caminho:linha, motivo) de recurso bruto do AgentCore ou ARN do Bedrock fora de fixtures gravadas."""
    achados = []
    for arq in sorted(raiz.rglob("*")):
        rel = arq.relative_to(raiz)
        if not arq.is_file() or arq.suffix not in EXTENSOES_CODIGO or arq.name == "package-lock.json":
            continue
        if any(p in PASTAS_IGNORADAS for p in rel.parts[:-1]):
            continue
        if "plataforma/agentes/" in arq.as_posix():
            continue
        texto = arq.read_text(encoding="utf-8", errors="replace")
        for m in RECURSO_AGENTCORE.finditer(texto):
            linha = texto.count("\n", 0, m.start()) + 1
            achados.append((f"{rel.as_posix()}:{linha}", f"recurso bruto {m.group(1)} fora do módulo registro-produto"))
        for m in ARN_BEDROCK.finditer(texto):
            linha = texto.count("\n", 0, m.start()) + 1
            achados.append((f"{rel.as_posix()}:{linha}", "ARN do Bedrock hardcoded fora de fixtures gravadas"))
    return achados


class TestPlataformaD03(unittest.TestCase):
    """TH-PLAT-01: a D03 só consome a plataforma pelo módulo registro-produto e pelo contrato SSM v1."""

    def test_th_plat_01_fixtures_violadoras_reprovam(self):
        bruto = violacoes_plat(FIXTURES_PLAT / "plat01-agentcore-bruto")
        self.assertTrue(any("aws_bedrockagentcore_gateway_target" in m for _, m in bruto),
                        "fixture plat01-agentcore-bruto deveria reprovar (recurso bruto do AgentCore)")
        arn = violacoes_plat(FIXTURES_PLAT / "plat01-arn-hardcoded")
        self.assertTrue(any("ARN do Bedrock" in m for _, m in arn),
                        "fixture plat01-arn-hardcoded deveria reprovar (ARN do Bedrock hardcoded)")

    def test_th_plat_01_codigo_da_d03_sem_recurso_bruto_nem_arn(self):
        self.assertTrue(M.is_dir(), f"{M} ausente")
        achados = violacoes_plat(M)
        self.assertEqual(achados, [], "TH-PLAT-01 violada:\n" + "\n".join(f"{c}: {m}" for c, m in achados))


if __name__ == "__main__":
    unittest.main()
