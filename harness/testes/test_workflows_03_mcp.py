"""TH-WF-01: workflows de apply, destroy e CI da 03-mcp-regras-cdb (T010; Art. III, Art. V, RNF-002)."""
from __future__ import annotations

from comum import *  # noqa: F401,F403

CHAVE = "03-mcp-regras-cdb"
WFS = AQUI.parent / ".github" / "workflows"
RX_SHA = re.compile(r"uses:\s*([\w.\-/]+)@([0-9a-f]{40})")


def ler(sufixo: str) -> str:
    arq = WFS / f"{CHAVE}-{sufixo}.yml"
    assert arq.exists(), f"falta {arq.name}"
    return arq.read_text(encoding="utf-8")


def codigo(txt: str) -> str:
    return "\n".join(l for l in txt.splitlines() if not l.lstrip().startswith("#"))


class TestWorkflowsDaD03(unittest.TestCase):
    def test_existem_tres_workflows(self):
        for s in ("apply", "destroy", "ci"):
            self.assertTrue((WFS / f"{CHAVE}-{s}.yml").exists(), s)

    def test_apply_segue_o_modelo(self):
        txt = ler("apply")
        topo = txt.split("\njobs:", 1)[0]
        self.assertIn("prazo_horas:", txt)
        m = re.search(r"prazo_horas:.*?default:\s*(\d+)", txt, re.S)
        self.assertIsNotNone(m)
        self.assertLessEqual(int(m.group(1)), 23)
        self.assertRegex(txt, r"environment:\s*aws-lab\s*\n")
        self.assertNotRegex(topo, r"id-token\s*:\s*write")
        self.assertIn("harness/infra.py registrar", txt)
        self.assertIn(f"CHAVE: {CHAVE}", txt)
        self.assertIn(f"STACK_NAME: {CHAVE}-lab", txt)
        self.assertNotIn("TROCAR", txt)

    def test_destroy_segue_o_modelo(self):
        txt = ler("destroy")
        topo = txt.split("\njobs:", 1)[0]
        self.assertIn("confirm_stack:", txt)
        self.assertRegex(txt, r"environment:\s*aws-lab-destroy\s*\n")
        self.assertNotRegex(topo, r"id-token\s*:\s*write")
        self.assertIn(f"PROJECT_TAG: {CHAVE}", txt)
        self.assertIn("resourcegroupstaggingapi get-resources", txt)
        self.assertIn("Key=project", txt)
        self.assertIn("PendingDeletion", txt)  # A02: chave KMS em exclusão não é sobra
        self.assertIn("harness/infra.py remover", txt)
        self.assertNotIn("TROCAR", txt)

    def test_actions_com_o_mesmo_sha_do_repositorio(self):
        shas = {}
        for arq in list(WFS.glob("*.yml")) + list((AQUI / "modelos").glob("*.yml")):
            for acao, sha in RX_SHA.findall(arq.read_text(encoding="utf-8")):
                shas.setdefault(acao, set()).add(sha)
        for s in ("apply", "destroy", "ci"):
            txt = ler(s)
            for linha in codigo(txt).splitlines():
                if "uses:" in linha:
                    self.assertRegex(linha, RX_SHA, linha)
            for acao, sha in RX_SHA.findall(txt):
                self.assertEqual(shas[acao], {sha}, acao)

    def test_ci_sem_credencial_e_sem_bedrock(self):
        txt = ler("ci")
        cod = codigo(txt)
        self.assertRegex(txt.split("\njobs:", 1)[0], r"\n\s*pull_request:")
        self.assertNotIn("id-token", cod)
        self.assertNotIn("configure-aws-credentials", cod)
        self.assertNotRegex(txt, r"(?i)bedrock|converse")
        self.assertNotIn("floci/floci:latest", txt)
        for cmd in ("npm test", "terraform fmt -check", "terraform validate", "terraform test"):
            self.assertIn(cmd, cod)


if __name__ == "__main__":
    unittest.main()
