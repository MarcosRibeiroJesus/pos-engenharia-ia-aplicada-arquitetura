"""Contrato de erro das ferramentas: tipo, retentativa e mensagem que orienta (D-112)."""
from __future__ import annotations

from comum import *  # noqa: F401,F403

sys.path.insert(0, str(AQUI))
import erros_ferramenta as ef  # noqa: E402

RAIZ = AQUI.parent


def _codigo():
    return [p for d in ("scripts", "harness") for p in (RAIZ / d).rglob("*.py")
            if "testes" not in p.parts and "node_modules" not in p.parts and not p.name.startswith("test_")]


def erro(**kw):
    base = {"isError": True, "tipo": "validacao", "categoria": "data_invalida", "retentavel": False,
            "mensagem": "O parâmetro `data` deve estar no formato AAAA-MM-DD."}
    return base | kw


class TestContratoDeErro(unittest.TestCase):
    def test_todo_erro_do_codigo_segue_o_contrato(self):
        self.assertEqual(ef.erros_no_codigo(_codigo()), [])

    def test_erro_bem_formado_e_sucesso_vazio(self):
        self.assertEqual(ef.problemas(erro()), [])
        self.assertEqual(ef.problemas({"isError": False, "resultados": []}), [])

    def test_so_transitorio_e_retentavel(self):
        self.assertEqual(ef.problemas(erro(tipo="transitorio", retentavel=True,
                                           mensagem="Tempo esgotado ao ler a memória; tente de novo em alguns segundos.")), [])
        for tipo in ("validacao", "negocio", "permissao"):
            self.assertTrue(ef.problemas(erro(tipo=tipo, retentavel=True)), tipo)
        self.assertTrue(ef.problemas(erro(tipo="transitorio", retentavel=False)))

    def test_mensagem_generica_ou_validacao_sem_formato(self):
        self.assertTrue(ef.problemas(erro(mensagem="Operation failed")))
        self.assertTrue(ef.problemas(erro(mensagem="Erro")))
        self.assertTrue(ef.problemas(erro(mensagem="O valor recebido para a data está incorreto.")))

    def test_campos_e_tipo_obrigatorios(self):
        self.assertTrue(ef.problemas({"isError": True, "mensagem": "Tempo esgotado ao consultar o grafo."}))
        self.assertTrue(ef.problemas(erro(tipo="desconhecido")))

    def test_gate_pega_erro_ruim_no_codigo(self):
        with tempfile.TemporaryDirectory() as tmp:
            arq = Path(tmp) / "m.py"
            arq.write_text('def f():\n    return {"isError": True, "categoria": "x", "retentavel": True, "mensagem": "falhou"}\n')
            achados = ef.erros_no_codigo([arq])
            self.assertTrue(achados)
            self.assertIn("tipo", " ".join(map(str, achados)))

    def test_servidor_pos_grafo_responde_no_contrato(self):
        sys.path.insert(0, str(RAIZ / "scripts" / "mcp_pos_grafo"))
        from servidor_mcp import ServidorMCPPosGrafo  # noqa: E402

        class MotorVazio:
            pass

        srv = ServidorMCPPosGrafo(motor=MotorVazio())
        for nome, args in (("nao_existe", {}), ("buscar_conteudo_pos", {"limite": "x"}),
                           ("obter_contexto_aula", {}), ("consultar_grafo_cypher", {"parametros": 1})):
            r = srv.chamar_ferramenta(nome, args)["structuredContent"]
            self.assertTrue(r["isError"], nome)
            self.assertEqual(ef.problemas(r), [], nome)

    def test_regra_documentada(self):
        regra = (RAIZ / ".claude" / "rules" / "erros-de-ferramenta.md").read_text(encoding="utf-8")
        for termo in ("is_error", "isError", "transitorio", "lista vazia", "D-112"):
            self.assertIn(termo, regra)
        for skill in ("servidor-mcp", "componente-claude"):
            self.assertIn("D-112", (RAIZ / ".claude" / "skills" / skill / "SKILL.md").read_text(encoding="utf-8"), skill)


def _transcript(pasta: Path, eventos: list[dict]) -> Path:
    arq = pasta / "s.jsonl"
    arq.write_text("\n".join(json.dumps(e) for e in eventos) + "\n", encoding="utf-8")
    return arq


def _uso(id_, nome, entrada):
    return {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": id_, "name": nome, "input": entrada}]}}


def _res(id_, conteudo, erro=True):
    return {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": id_, "is_error": erro, "content": conteudo}]}}


class TestObservabilidadeDeErros(unittest.TestCase):
    def test_conta_por_tipo_e_retentativa_indevida(self):
        val = json.dumps({"isError": True, "tipo": "validacao", "categoria": "x", "retentavel": False, "mensagem": "m"})
        tra = json.dumps({"isError": True, "tipo": "transitorio", "categoria": "y", "retentavel": True, "mensagem": "m"})
        with tempfile.TemporaryDirectory() as tmp:
            arq = _transcript(Path(tmp), [
                _uso("1", "mcp__pos-grafo__buscar", {"q": ""}), _res("1", val),
                _uso("2", "mcp__pos-grafo__buscar", {"q": ""}), _res("2", val),          # repetiu após validação
                _uso("3", "mcp__pos-grafo__obter", {"id": 1}), _res("3", [{"type": "text", "text": tra}]),
                _uso("4", "mcp__pos-grafo__obter", {"id": 1}), _res("4", "ok", erro=False),  # retentar transitório é certo
                _uso("5", "Bash", {"command": "false"}), _res("5", "exit 1"),
                _uso("6", "mcp__outro__x", {}), _res("6", "Operation failed"),
            ])
            r = ef.observar([arq])
        self.assertEqual(r["chamadas"], 6)
        self.assertEqual(r["erros"], 5)
        self.assertEqual(r["por_tipo"], {"validacao": 2, "transitorio": 1, "nativa": 1, "sem_contrato": 1})
        self.assertEqual(ef.classificar("Bash", "Permission denied by the user"), "permissao")
        self.assertEqual(r["retentativas_indevidas"], 1)

    def test_hook_grava_erros_e_relatorio_soma(self):
        sys.path.insert(0, str(RAIZ / ".claude" / "hooks"))
        import registrar_uso  # noqa: E402
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            (raiz / "harness").mkdir()
            (raiz / "harness" / "erros_ferramenta.py").write_text((AQUI / "erros_ferramenta.py").read_text(encoding="utf-8"))
            ev = [_uso("1", "Bash", {}), _res("1", "falhou"),
                  {"type": "assistant", "message": {"id": "m", "model": "claude-sonnet", "usage": {"output_tokens": 1}}}]
            arq = _transcript(raiz, ev)
            destino = registrar_uso.registrar({"transcript_path": str(arq), "session_id": "s"}, raiz)
            reg = json.loads(destino.read_text(encoding="utf-8"))
        self.assertEqual(reg["erros_ferramenta"]["erros"], 1)
        total = ef.somar([reg, reg, {"modelos": {}}])
        self.assertEqual((total["sessoes"], total["erros"]), (2, 2))

    def test_nome_de_tool_no_registro_publico_e_saneado(self):
        srv = {"pos-grafo"}
        self.assertEqual(ef.nome_publico("Bash", srv), "Bash")
        self.assertEqual(ef.nome_publico("mcp__pos-grafo__buscar", srv), "mcp__pos-grafo")
        self.assertEqual(ef.nome_publico("mcp__pos-grafo__ghp_" + "x" * 36, srv), "mcp__pos-grafo")
        self.assertEqual(ef.nome_publico("mcp__monday_com__search", srv), "mcp__externo")
        for ruim in ("ghp_" + "a" * 36, "Bash2", "/home/user/.env", "mcp__pos-grafo"):
            self.assertIn(ef.nome_publico(ruim, srv), ("invalida", "mcp__externo"), ruim)
