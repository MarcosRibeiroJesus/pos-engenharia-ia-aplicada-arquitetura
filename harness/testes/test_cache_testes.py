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

    def test_registro_plantado_ou_alterado_nao_vale(self):
        """Achado da revisão D-102: arquivo escrito na pasta do cache não pode virar verde."""
        k, tree = ct.chave(self.raiz, self.cmd, [])
        pasta = ct.pasta_cache(self.raiz)
        pasta.mkdir(parents=True, exist_ok=True)
        (pasta / f"{k}.json").write_text(json.dumps({"quando": 9e12}))
        ct.rodar(self.raiz, "t", self.cmd, [])
        reg = json.loads((pasta / f"{k}.json").read_text())
        (pasta / f"{k}.json").write_text(json.dumps(reg | {"quando": reg["quando"] + 3600}))
        ct.rodar(self.raiz, "t", self.cmd, [])
        (pasta / f"{k}.json").write_text(json.dumps(reg | {"tree": "0" * 40}))
        ct.rodar(self.raiz, "t", self.cmd, [])
        self.assertEqual(self.vezes(), 3)

    def test_assume_unchanged_nao_esconde_mudanca(self):
        ct.rodar(self.raiz, "t", self.cmd, [])
        subprocess.run(["git", "update-index", "--assume-unchanged", "a.py"], cwd=self.raiz, check=True)
        (self.raiz / "a.py").write_text("x = 3\n")
        ct.rodar(self.raiz, "t", self.cmd, [])
        self.assertEqual(self.vezes(), 2)

    def test_arquivo_ignorado_declarado_entra_na_chave(self):
        (self.raiz / ".gitignore").write_text("deps/\n")
        (self.raiz / "deps").mkdir()
        (self.raiz / "deps" / "lock").write_text("v1")
        ct.rodar(self.raiz, "t", self.cmd, [], arquivos=["deps/lock"])
        (self.raiz / "deps" / "lock").write_text("v2")
        ct.rodar(self.raiz, "t", self.cmd, [], arquivos=["deps/lock"])
        self.assertEqual(self.vezes(), 2)

    def test_path_entra_na_chave_por_padrao(self):
        ct.rodar(self.raiz, "t", self.cmd, [])
        antigo = os.environ.get("PATH", "")
        os.environ["PATH"] = antigo + os.pathsep + "/inexistente"
        try:
            ct.rodar(self.raiz, "t", self.cmd, [])
        finally:
            os.environ["PATH"] = antigo
        self.assertEqual(self.vezes(), 2)

    def test_codigo_alterado_durante_o_teste_nao_e_guardado(self):
        alvo = self.raiz / "a.py"
        cmd = self.cmd[:-1] + [self.cmd[-1] + f"; open({str(alvo)!r}, 'w').write('x = 9')"]
        ct.rodar(self.raiz, "t", cmd, [])
        alvo.write_text("x = 1\n")
        ct.rodar(self.raiz, "t", cmd, [])
        self.assertEqual(self.vezes(), 2)

    def test_documentado_no_ritual(self):
        for arq in ("AGENTS.md", ".claude/skills/retomar/SKILL.md", ".claude/skills/executar-tarefas/SKILL.md"):
            self.assertIn("cache_testes.py rodar", (AQUI.parent / arq).read_text(encoding="utf-8"), arq)
        executor = (AQUI.parent / ".claude/skills/executar-tarefas/SKILL.md").read_text(encoding="utf-8")
        self.assertIn("--sem-cache", executor)
