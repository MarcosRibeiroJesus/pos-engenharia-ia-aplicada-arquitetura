"""Testes do gate de PR aberto (D-101). Rodar: python3 -m unittest test_gate_pr_aberto."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import gate_pr_aberto as hook  # noqa: E402


def git(cwd, *args):
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)


class TestGatePrAberto(unittest.TestCase):
    def setUp(self):
        self.raiz = Path(tempfile.mkdtemp())
        origem = self.raiz / "origem.git"
        self.repo = self.raiz / "repo"
        git(self.raiz, "init", "--bare", "-b", "main", str(origem))
        git(self.raiz, "clone", str(origem), str(self.repo))
        for chave, valor in (("user.email", "t@t"), ("user.name", "t"), ("commit.gpgsign", "false")):
            git(self.repo, "config", chave, valor)
        git(self.repo, "checkout", "-b", "main")
        (self.repo / "a.txt").write_text("a", encoding="utf-8")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-m", "base")
        git(self.repo, "push", "-u", "origin", "main")
        self.bin = self.raiz / "bin"
        self.bin.mkdir()
        self.path_antigo = os.environ["PATH"]
        os.environ["PATH"] = str(self.bin) + os.pathsep + self.path_antigo
        self.addCleanup(lambda: os.environ.__setitem__("PATH", self.path_antigo))

    def gh_falso(self, saida):
        if os.name == "nt":
            (self.bin / "gh.cmd").write_text(f"@echo off\r\necho {saida}\r\n", encoding="utf-8")
        else:
            p = self.bin / "gh"
            p.write_text(f"#!/bin/sh\necho '{saida}'\n", encoding="utf-8")
            p.chmod(0o755)

    def commit_no_branch(self):
        git(self.repo, "checkout", "-b", "feat/x")
        (self.repo / "b.txt").write_text("b", encoding="utf-8")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-m", "trabalho")

    def projeto(self, tasks):
        """Registra o branch feat/x como projeto, com o tasks.md dado, e comita tudo no branch."""
        self.commit_no_branch()
        (self.repo / "harness").mkdir()
        (self.repo / "harness" / "estado.json").write_text(json.dumps({"projetos": [
            {"chave": "99-p", "branch": "feat/x", "specs": "specs/99-p/"}]}), encoding="utf-8")
        (self.repo / "specs" / "99-p").mkdir(parents=True)
        (self.repo / "specs" / "99-p" / "tasks.md").write_text(tasks, encoding="utf-8")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-m", "plano")

    def test_projeto_com_plano_completo_sem_pr_bloqueia(self):
        self.gh_falso("[]")
        self.projeto("- [x] T001 [a] um\n- [ ] T002 [DONO] manual\n- [x] T003 [a] tres\n")
        git(self.repo, "push", "-u", "origin", "feat/x")
        self.assertEqual(self.decidir()["decision"], "block")

    def test_projeto_com_tarefa_aberta_nao_bloqueia(self):
        self.gh_falso("[]")
        self.projeto("- [x] T001 [a] um\n- [ ] T002 [a] dois\n")
        self.assertIsNone(self.decidir())

    def test_wip_fora_de_projeto_nao_bloqueia(self):
        self.gh_falso("[]")
        git(self.repo, "checkout", "-b", "feat/y")
        (self.repo / "c.txt").write_text("c", encoding="utf-8")
        git(self.repo, "add", "-A")
        git(self.repo, "commit", "-m", "wip: meio caminho")
        self.assertIsNone(self.decidir())

    def decidir(self, **extra):
        return hook.decidir({"cwd": str(self.repo), **extra})

    def test_bloqueia_com_commits_sem_upstream(self):
        self.gh_falso("[{\"number\": 1}]")
        self.commit_no_branch()
        r = self.decidir()
        self.assertEqual(r["decision"], "block")
        self.assertIn("D-101", r["reason"])

    def test_bloqueia_sem_pr_aberto(self):
        self.gh_falso("[]")
        self.commit_no_branch()
        git(self.repo, "push", "-u", "origin", "feat/x")
        self.assertEqual(self.decidir()["decision"], "block")

    def test_passa_com_pr_aberto_e_push_feito(self):
        self.gh_falso("[{\"number\": 7}]")
        self.commit_no_branch()
        git(self.repo, "push", "-u", "origin", "feat/x")
        self.assertIsNone(self.decidir())

    def test_passa_no_main(self):
        self.gh_falso("[]")
        self.assertIsNone(self.decidir())

    def test_passa_com_stop_hook_active(self):
        self.gh_falso("[]")
        self.commit_no_branch()
        self.assertIsNone(self.decidir(stop_hook_active=True))

    def test_passa_se_git_der_erro(self):
        self.assertIsNone(hook.decidir({"cwd": str(self.raiz / "nao-existe")}))
        self.assertIsNone(hook.decidir({"cwd": str(self.raiz)}))

    def test_gh_com_falha_so_cobre_commits_nao_enviados(self):
        if os.name == "nt":
            (self.bin / "gh.cmd").write_text("@echo off\r\nexit /b 1\r\n", encoding="utf-8")
        else:
            p = self.bin / "gh"
            p.write_text("#!/bin/sh\nexit 1\n", encoding="utf-8")
            p.chmod(0o755)
        self.commit_no_branch()
        git(self.repo, "push", "-u", "origin", "feat/x")
        self.assertIsNone(self.decidir())


if __name__ == "__main__":
    unittest.main()
