"""Observabilidade em SQLite (D-115): modelos, tools e MCPs com mais falhas."""
from __future__ import annotations

import os
import sqlite3
import unittest.mock

from comum import *  # noqa: F401,F403

sys.path.insert(0, str(AQUI))
import observabilidade as obs  # noqa: E402


def _uso(id_, nome, entrada, modelo="claude-sonnet-5-5"):
    return {"type": "assistant", "timestamp": "2026-12-17T10:00:00Z",
            "message": {"model": modelo, "content": [{"type": "tool_use", "id": id_, "name": nome, "input": entrada}]}}


def _res(id_, conteudo="ok", erro=False):
    return {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": id_, "is_error": erro,
                                                     "content": conteudo}]}}


VAL = json.dumps({"isError": True, "tipo": "validacao", "categoria": "x", "retentavel": False, "mensagem": "m"})


class TestObservabilidadeSQLite(unittest.TestCase):
    def _base(self, tmp):
        arq = Path(tmp) / "s1.jsonl"
        arq.write_text("\n".join(json.dumps(e) for e in [
            _uso("1", "mcp__pos-grafo__buscar", {"q": ""}), _res("1", VAL, True),
            _uso("2", "mcp__pos-grafo__buscar", {"q": ""}), _res("2", VAL, True),
            _uso("3", "Bash", {"command": "ls"}, "claude-opus-5-5"), _res("3"),
            _uso("4", "Read", {"file_path": "x"}, "claude-opus-5-5"), _res("4", "Permission denied", True),
            _uso("5", "mcp__evil;drop__x y", {}), _res("5", "erro", True),
        ]) + "\n")
        con = obs.abrir(Path(tmp) / "obs.sqlite")
        obs.gravar_sessao(con, [arq], "s1", "branch-x")
        return con, arq

    def test_uma_linha_por_chamada_com_modelo_tool_e_mcp(self):
        with tempfile.TemporaryDirectory() as tmp:
            con, _ = self._base(tmp)
            rows = con.execute("SELECT tool_use_id, modelo, tool, servidor_mcp, erro, tipo, retentativa_indevida "
                               "FROM chamadas ORDER BY tool_use_id").fetchall()
        self.assertEqual(len(rows), 5)
        self.assertEqual(rows[1], ("2", "claude-sonnet-5-5", "mcp__pos-grafo__buscar", "pos-grafo", 1, "validacao", 1))
        self.assertEqual(rows[3][5], "permissao")
        self.assertEqual(rows[4][2:4], ("mcp__invalido__invalido", "invalido"))

    def test_piores_por_modelo_tool_e_mcp(self):
        with tempfile.TemporaryDirectory() as tmp:
            con, arq = self._base(tmp)
            obs.gravar_sessao(con, [arq], "s1", "branch-x")  # regravar a sessão não duplica
            self.assertEqual(con.execute("SELECT COUNT(*) FROM chamadas").fetchone()[0], 5)
            self.assertEqual(obs.piores(con, "modelo")[0][:3], ("claude-sonnet-5-5", 3, 3))
            self.assertEqual(obs.piores(con, "mcp")[0], ("pos-grafo", 2, 2, 100.0, 1))
            self.assertEqual(obs.piores(con, "tool")[0][0], "mcp__pos-grafo__buscar")

    def test_base_fora_do_repositorio_e_consulta_so_leitura(self):
        base = obs.caminho_base()
        self.assertNotIn(str(AQUI.parent / "harness"), str(base))
        with tempfile.TemporaryDirectory() as tmp:
            self._base(tmp)
            with self.assertRaises(sqlite3.OperationalError):
                obs.main(["--base", str(Path(tmp) / "obs.sqlite"), "sql", "DELETE FROM chamadas"])

    def test_hook_grava_na_base(self):
        sys.path.insert(0, str(AQUI.parent / ".claude" / "hooks"))
        import registrar_uso
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            (raiz / "harness").mkdir()
            for m in ("erros_ferramenta.py", "observabilidade.py"):
                (raiz / "harness" / m).write_text((AQUI / m).read_text(encoding="utf-8"))
            arq = raiz / "s.jsonl"
            arq.write_text("\n".join(json.dumps(e) for e in [
                _uso("1", "Bash", {}), _res("1", "x", True),
                {"type": "assistant", "message": {"id": "m", "model": "claude-sonnet-5-5", "usage": {"output_tokens": 1}}},
            ]) + "\n")
            with unittest.mock.patch.dict(os.environ, {"HARNESS_OBS_DB": str(raiz / "o.sqlite")}):
                registrar_uso.registrar({"transcript_path": str(arq), "session_id": "s"}, raiz)
            con = sqlite3.connect(raiz / "o.sqlite")
            self.assertEqual(con.execute("SELECT tool, erro FROM chamadas").fetchall(), [("Bash", 1)])
            con.close()
