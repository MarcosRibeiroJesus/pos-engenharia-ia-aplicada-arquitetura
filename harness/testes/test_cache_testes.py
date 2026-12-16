"""Cache de resultado de testes pelo conteúdo do código (D-111)."""
from __future__ import annotations

import os

from comum import *  # noqa: F401,F403

sys.path.insert(0, str(AQUI))
import cache_testes as ct  # noqa: E402


def _repo(tmp: Path) -> Path:
    raiz = tmp / "r"
    raiz.mkdir()
    for c in (["init", "-q"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]):
        subprocess.run(["git", *c], cwd=raiz, check=True)
    (raiz / "a.py").write_text("x = 1\n")
    subprocess.run(["git", "add", "-A"], cwd=raiz, check=True)
    subprocess.run(["git", "commit", "-qm", "c"], cwd=raiz, check=True)
    return raiz


class TestCacheDeTestes(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.raiz = _repo(Path(self._tmp.name))
        self.contador = self.raiz.parent / "rodou"
        self.cmd = [sys.executable, "-c", f"open({str(self.contador)!r}, 'a').write('x')"]

    def tearDown(self):
        self._tmp.cleanup()

    def vezes(self):
        return len(self.contador.read_text()) if self.contador.exists() else 0

    def test_mesmo_codigo_usa_o_resultado_guardado(self):
        self.assertEqual(ct.rodar(self.raiz, "t", self.cmd, []), 0)
        self.assertEqual(ct.rodar(self.raiz, "t", self.cmd, []), 0)
        self.assertEqual(self.vezes(), 1)

    def test_mudanca_nao_comitada_ou_arquivo_novo_roda_de_novo(self):
        ct.rodar(self.raiz, "t", self.cmd, [])
        (self.raiz / "a.py").write_text("x = 2\n")
        ct.rodar(self.raiz, "t", self.cmd, [])
        (self.raiz / "novo.py").write_text("y = 1\n")
        ct.rodar(self.raiz, "t", self.cmd, [])
        self.assertEqual(self.vezes(), 3)

    def test_registro_de_uso_nao_invalida(self):
        ct.rodar(self.raiz, "t", self.cmd, [])
        (self.raiz / "harness" / "uso").mkdir(parents=True)
        (self.raiz / "harness" / "uso" / "s.json").write_text("{}")
        ct.rodar(self.raiz, "t", self.cmd, [])
        self.assertEqual(self.vezes(), 1)

    def test_indice_real_nao_muda(self):
        (self.raiz / "novo.py").write_text("y = 1\n")
        ct.rodar(self.raiz, "t", self.cmd, [])
        status = subprocess.run(["git", "status", "--porcelain"], cwd=self.raiz, capture_output=True, text=True).stdout
        self.assertIn("?? novo.py", status)

    def test_falha_nao_entra_no_cache(self):
        falha = self.cmd[:-1] + [self.cmd[-1] + "; raise SystemExit(1)"]
        self.assertEqual(ct.rodar(self.raiz, "t", falha, []), 1)
        self.assertEqual(ct.rodar(self.raiz, "t", falha, []), 1)
        self.assertEqual(self.vezes(), 2)

    def test_comando_variavel_e_sem_cache_mudam_a_chave(self):
        ct.rodar(self.raiz, "t", self.cmd, [])
        ct.rodar(self.raiz, "t", self.cmd + ["--outro"], [])
        os.environ["CT_TESTE"] = "1"
        try:
            ct.rodar(self.raiz, "t", self.cmd, ["CT_TESTE"])
        finally:
            del os.environ["CT_TESTE"]
        ct.rodar(self.raiz, "t", self.cmd, [], sem_cache=True)
        self.assertEqual(self.vezes(), 4)

    def test_entrada_vencida_roda_de_novo(self):
        ct.rodar(self.raiz, "t", self.cmd, [], agora=lambda: 0.0)
        ct.rodar(self.raiz, "t", self.cmd, [], agora=lambda: ct.VALIDADE_S + 1.0)
        self.assertEqual(self.vezes(), 2)

    def test_documentado_no_ritual(self):
        for arq in ("AGENTS.md", ".claude/skills/retomar/SKILL.md", ".claude/skills/executar-tarefas/SKILL.md"):
            self.assertIn("cache_testes.py rodar", (AQUI.parent / arq).read_text(encoding="utf-8"), arq)
