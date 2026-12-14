"""Auditoria de segurança antes de qualquer PR: skill security-audit da Cloudflare, modo diff review (D-102)."""
from __future__ import annotations

import os
import shutil

from comum import *  # noqa: F401,F403

import auditoria_seguranca as aud  # noqa: E402

RAIZ = AQUI.parent
sys.path.insert(0, str(RAIZ / ".claude" / "hooks"))
import gate_entrega  # noqa: E402

TEM_NODE = shutil.which("node") is not None


def repo(tmp: Path) -> Path:
    r = tmp / "r"
    sh(tmp, "git", "init", "-q", "-b", "main", str(r))
    for k, v in (("user.email", "t@t"), ("user.name", "t"), ("commit.gpgsign", "false"), ("core.hooksPath", "/dev/null")):
        sh(r, "git", "config", k, v)
    (r / "README.md").write_text("x\n")
    sh(r, "git", "add", ".")
    sh(r, "git", "commit", "-qm", "base")
    sh(r, "git", "checkout", "-q", "-b", "feat")
    return r


def comitar(r: Path, nome: str, texto: str) -> None:
    (r / nome).write_text(texto)
    sh(r, "git", "add", ".")
    sh(r, "git", "commit", "-qm", nome)


class TestRegraEDocumentos(unittest.TestCase):
    def test_skill_da_cloudflare_esta_no_repositorio_e_na_copia_do_antigravity(self):
        for pasta in (".claude/skills/security-audit", ".agents/skills/security-audit"):
            skill = RAIZ / pasta / "SKILL.md"
            self.assertTrue(skill.is_file(), f"falta {pasta}/SKILL.md")
            self.assertIn("name: security-audit", skill.read_text(encoding="utf-8"))
            self.assertTrue((RAIZ / pasta / "LICENSE").is_file(), "licença MIT da Cloudflare acompanha a cópia")

    def test_regra_vale_sempre_e_cita_o_script(self):
        texto = (RAIZ / ".claude/rules/security-audit.md").read_text(encoding="utf-8")
        self.assertFalse(texto.startswith("---"), "sem `paths`: a regra vale para todo arquivo")
        self.assertIn("harness/auditoria_seguranca.py", texto)
        self.assertIn("D-102", texto)

    def test_claude_md_e_agents_md_trazem_a_regra(self):
        for arq in ("CLAUDE.md", "AGENTS.md"):
            texto = (RAIZ / arq).read_text(encoding="utf-8")
            self.assertIn("security-audit", texto, arq)
            self.assertIn("auditoria_seguranca.py", texto, arq)


class TestGateDoPR(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.r = repo(self.tmp)
        comitar(self.r, "app.py", "print(1)\n")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_sem_auditoria_bloqueia(self):
        self.assertIn("security-audit", aud.motivo_bloqueio(self.r, "main"))

    def test_auditoria_aprovada_do_head_libera(self):
        aud.gravar(self.r, aud.head(self.r), "main", 0, self.tmp)
        self.assertIsNone(aud.motivo_bloqueio(self.r, "main"))

    def test_commit_novo_depois_da_auditoria_bloqueia(self):
        aud.gravar(self.r, aud.head(self.r), "main", 0, self.tmp)
        comitar(self.r, "app2.py", "print(2)\n")
        self.assertIn("Audite de novo", aud.motivo_bloqueio(self.r, "main"))

    def test_auditoria_com_achado_bloqueante_bloqueia(self):
        for status in (1, 2, 3, 4):
            aud.gravar(self.r, aud.head(self.r), "main", status, self.tmp)
            self.assertIn("não passou", aud.motivo_bloqueio(self.r, "main"), status)

    def test_base_que_pula_commits_do_branch_bloqueia(self):
        aud.gravar(self.r, aud.head(self.r), "HEAD", 0, self.tmp)  # diff vazio: nada revisado
        self.assertIn("não cobriu", aud.motivo_bloqueio(self.r, "main"))
        aud.gravar(self.r, aud.head(self.r), "HEAD~1", 0, self.tmp)
        self.assertIsNone(aud.motivo_bloqueio(self.r, "main"))

    def test_preparar_com_base_head_nao_libera_o_pr(self):
        out = self.tmp / "o"
        cwd = os.getcwd()
        os.chdir(self.r)
        try:
            aud.main(["preparar", "--base", "HEAD", "--out", str(out)])
        finally:
            os.chdir(cwd)
        self.assertIsNotNone(aud.motivo_bloqueio(self.r, "main"))

    def test_fora_de_um_repositorio_bloqueia(self):
        self.assertIn("não achei o repositório", aud.motivo_bloqueio(self.tmp / "nada", "main"))

    def test_hook_nega_criar_pr_pela_graphql(self):
        self.assertTrue(gate_entrega.ABRE_PR.search("gh api graphql -f query='mutation { createPullRequest(input: {}) { x } }'"))

    def test_registro_fica_fora_da_arvore_de_trabalho(self):
        aud.gravar(self.r, aud.head(self.r), "main", 0, self.tmp)
        self.assertEqual(sh(self.r, "git", "status", "--porcelain"), "")

    def test_hook_nega_abrir_pr_mas_nao_push_nem_edicao(self):
        self.assertTrue(gate_entrega.ABRE_PR.search("gh pr create --title t"))
        self.assertTrue(gate_entrega.ABRE_PR.search("gh pr ready 12"))
        self.assertTrue(gate_entrega.ABRE_PR.search("gh api repos/o/r/pulls -f title=t"))
        self.assertFalse(gate_entrega.ABRE_PR.search("git push -u origin feat"))
        self.assertFalse(gate_entrega.ABRE_PR.search("gh pr edit 12 --body b"))
        self.assertFalse(gate_entrega.ABRE_PR.search("gh api repos/o/r/pulls/12/comments"))


@unittest.skipUnless(TEM_NODE, "node ausente")
class TestFluxoComASkill(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.r = repo(self.tmp)
        self.out = self.tmp / "out"
        self.cwd = os.getcwd()
        os.chdir(self.r)

    def tearDown(self):
        os.chdir(self.cwd)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_mudanca_so_de_docs_e_aprovada_sem_revisor(self):
        comitar(self.r, "NOTAS.md", "só texto\n")
        self.assertEqual(aud.main(["preparar", "--base", "main", "--out", str(self.out)]), 0)
        self.assertIsNone(aud.motivo_bloqueio(self.r, "main"))

    def test_modelo_de_ameacas_vem_do_caminho_do_dono(self):
        (self.r / "docs/seguranca").mkdir(parents=True)
        comitar(self.r, "docs/seguranca/THREAT-MODEL.md", "# Threat model\n")
        sh(self.r, "git", "checkout", "-q", "main")
        sh(self.r, "git", "merge", "-q", "feat")
        sh(self.r, "git", "checkout", "-q", "feat")
        comitar(self.r, "app.js", "module.exports = 2;\n")
        aud.main(["preparar", "--base", "main", "--out", str(self.out)])
        meta = json.loads((self.out / "review-meta.json").read_text())
        self.assertEqual(meta["threat_model"]["path"], aud.MODELO_AMEACAS)

    def test_codigo_exige_revisor_e_gate_sem_achados_aprova(self):
        comitar(self.r, "app.js", "module.exports = (a) => a + 1;\n")
        self.assertEqual(aud.main(["preparar", "--base", "main", "--out", str(self.out)]), 0)
        self.assertTrue((self.out / "review-packet.md").is_file())
        meta = json.loads((self.out / "review-meta.json").read_text())
        self.assertNotIn("skills/security-audit", str((meta.get("threat_model") or {}).get("path")),
                         "o THREAT-MODEL.md da skill é só o formato, não o modelo de ameaças do repositório")
        self.assertIsNotNone(aud.motivo_bloqueio(self.r, "main"), "pacote pronto ainda não é auditoria")
        (self.out / "review-output.txt").write_text(json.dumps({"findings": [], "notes": "sem achados"}))
        self.assertEqual(aud.main(["registrar", "--out", str(self.out)]), 0)
        self.assertIsNone(aud.motivo_bloqueio(self.r, "main"))

    def test_resposta_malformada_nao_conta_como_auditoria(self):
        comitar(self.r, "app.js", "module.exports = 1;\n")
        aud.main(["preparar", "--base", "main", "--out", str(self.out)])
        (self.out / "review-output.txt").write_text("não é json")
        self.assertEqual(aud.main(["registrar", "--out", str(self.out)]), 1)
        self.assertIn("não passou", aud.motivo_bloqueio(self.r, "main"))
