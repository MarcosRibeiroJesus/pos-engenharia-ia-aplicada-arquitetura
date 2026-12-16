"""Grafo de decisões da memória compartilhada no MCP pos-grafo (D-103, D-104)."""
from __future__ import annotations

from comum import *  # noqa: F401,F403

sys.path.insert(0, str(AQUI.parent))
from scripts.mcp_pos_grafo.decisoes import GrafoDecisoes, ServicoDecisoes  # noqa: E402
from scripts.mcp_pos_grafo.servidor_mcp import TOOLS_MCP, ServidorMCPPosGrafo  # noqa: E402

HISTORICO = """# Memória compartilhada: histórico de decisões

Registro completo.

### 2026-12-14 · D-070 · Terraform na nuvem, em paralelo · fonte: Marcos
- Substitui a D-042. Atualiza a D-041 no ponto das perguntas. Ver também D-030.
- Vale para o `03-mcp-regras-cdb` e a D03 (MCP do CDB).
**Aplicado em:** `CLAUDE.md` (Sessões), `.claude/hooks/gate_execucao.py`, branch `harness/x`, PR #9.

### 2026-12-11 · D-050 a D-052 · Pacote de respostas · fonte: Marcos
- Três respostas da D01 (recomendação) num bloco só.
**Aplicado em:** `specs/01-recomendacao/spec.md`.

### 2026-11-24 · D02-P6 · Permissions boundary nas roles · fonte: Marcos
- Boundary em toda role criada pelo deploy.

### 2026-11-22 · D-042 · Terraform só na máquina do dono · fonte: Marcos
- Ciclo local de Terraform, com Floci no Docker do dono.
**Aplicado em:** `CLAUDE.md`.

### 2026-11-21 · D-041 · Perguntas só no chat · fonte: Marcos
- O dono responde por múltipla escolha.

### 2026-11-20 · D-030 · Caminho padrão de projeto · fonte: delegada
- `harness/novo_projeto.py` cria o projeto.
"""

PROJETOS = ["01-recomendacao", "03-mcp-regras-cdb"]


def servico(texto: str = HISTORICO) -> ServicoDecisoes:
    return ServicoDecisoes(leitor=lambda: texto, projetos=lambda: PROJETOS)


class TestGrafoDecisoes(unittest.TestCase):
    def setUp(self):
        self.g = GrafoDecisoes(HISTORICO, PROJETOS)

    def test_um_no_por_id_inclusive_intervalo_e_pergunta(self):
        self.assertEqual(sorted(self.g.decisoes),
                         ["D-030", "D-041", "D-042", "D-050", "D-051", "D-052", "D-070", "D02-P6"])
        self.assertEqual(self.g.decisoes["D-051"].titulo, "Pacote de respostas")
        self.assertEqual(self.g.decisoes["D-030"].fonte, "delegada")

    def test_arestas_substitui_atualiza_cita(self):
        d = self.g.decisoes["D-070"]
        self.assertEqual(d.substitui, {"D-042"})
        self.assertEqual(d.atualiza, {"D-041"})
        self.assertEqual(d.cita, {"D-030"})

    def test_substituida_sai_de_em_vigor_e_mostra_a_cadeia(self):
        self.assertFalse(self.g.em_vigor("D-042"))
        self.assertTrue(self.g.em_vigor("D-041"), "atualizar não tira de vigor")
        o = self.g.obter("d-042")
        self.assertEqual(o["substituida_por"], ["D-070"])
        self.assertEqual(o["cadeia_ate_em_vigor"], ["D-070"])
        self.assertEqual(self.g.obter("D-030")["citada_por"], ["D-070"])

    def test_aplicado_em_so_traz_caminhos(self):
        self.assertEqual(self.g.decisoes["D-070"].aplicado_em,
                         ["CLAUDE.md", ".claude/hooks/gate_execucao.py", "harness/x"])

    def test_afeta_projeto_e_disciplina(self):
        self.assertEqual(self.g.decisoes["D-070"].afeta, {"projeto:03-mcp-regras-cdb", "disciplina:D03"})
        self.assertIn("projeto:01-recomendacao", self.g.decisoes["D-050"].afeta)

    def test_busca_por_arquivo_projeto_e_termo(self):
        ids = lambda r: [x["id"] for x in r]  # noqa: E731
        self.assertEqual(ids(self.g.buscar(arquivo=".claude/hooks/gate_execucao.py")), ["D-070"])
        self.assertEqual(ids(self.g.buscar(arquivo="CLAUDE.md")), ["D-070"], "a D-042 substituída fica de fora")
        self.assertEqual(ids(self.g.buscar(arquivo="CLAUDE.md", incluir_substituidas=True)), ["D-070", "D-042"])
        self.assertEqual(ids(self.g.buscar(projeto="d03")), ["D-070"])
        self.assertEqual(ids(self.g.buscar(projeto="01-recomendacao")), ["D-052", "D-051", "D-050"])
        self.assertEqual(ids(self.g.buscar(termo="perguntas chat")), ["D-041", "D-070"])
        self.assertEqual(ids(self.g.buscar(termo="boundary")), ["D02-P6"])

    def test_resumo_nao_repete_o_aplicado_em(self):
        r = self.g.buscar(termo="terraform")[0]
        self.assertNotIn("Aplicado em", r["resumo"])


class TestToolsMcp(unittest.TestCase):
    def setUp(self):
        self.srv = ServidorMCPPosGrafo(motor=object(), decisoes=servico())

    def test_contrato_das_tools(self):
        nomes = {t["name"]: t for t in TOOLS_MCP}
        for n in ("buscar_decisoes", "obter_decisao"):
            self.assertIs(nomes[n]["inputSchema"]["additionalProperties"], False)
            for parte in ("O que faz:", "Quando usar:", "Quando NÃO usar:", "Unidades de entrada/saída:"):
                self.assertIn(parte, nomes[n]["description"])

    def test_buscar_e_obter_pelo_jsonrpc(self):
        r = self.srv.chamar_ferramenta("buscar_decisoes", {"arquivo": "CLAUDE.md"})
        self.assertFalse(r["isError"])
        self.assertEqual(r["structuredContent"]["decisoes"][0]["id"], "D-070")
        r = self.srv.chamar_ferramenta("obter_decisao", {"id": "D-042"})
        self.assertFalse(r["structuredContent"]["decisao"]["em_vigor"])

    def test_erros_estruturados(self):
        casos = [
            ("buscar_decisoes", {}, "parametro_obrigatorio_ausente"),
            ("buscar_decisoes", {"termo": "x", "limite": 99}, "parametro_invalido"),
            ("buscar_decisoes", {"termo": "x", "limite": True}, "parametro_invalido"),
            ("obter_decisao", {"id": "42"}, "parametro_invalido"),
            ("obter_decisao", {"id": "D-999"}, "nao_encontrada"),
        ]
        for nome, args, categoria in casos:
            r = self.srv.chamar_ferramenta(nome, args)
            self.assertTrue(r["isError"], (nome, args))
            self.assertEqual(r["structuredContent"]["categoria"], categoria)

    def test_memoria_indisponivel_e_retentavel(self):
        def falha():
            raise RuntimeError("sem rede")
        srv = ServidorMCPPosGrafo(motor=object(), decisoes=ServicoDecisoes(leitor=falha, projetos=lambda: []))
        r = srv.chamar_ferramenta("buscar_decisoes", {"termo": "x"})["structuredContent"]
        self.assertEqual((r["categoria"], r["retentavel"]), ("memoria_indisponivel", True))

    def test_recarrega_quando_a_memoria_muda(self):
        textos = [HISTORICO]
        s = ServicoDecisoes(leitor=lambda: textos[0], projetos=lambda: PROJETOS)
        self.assertEqual(s.obter_decisao("D-099")["categoria"], "nao_encontrada")
        textos[0] = HISTORICO.replace("Registro completo.\n", "Registro completo.\n\n"
                                      "### 2026-12-16 · D-099 · Nova · fonte: Marcos\n- texto\n")
        self.assertFalse(s.obter_decisao("D-099")["isError"])


class TestLeituraDaMemoria(unittest.TestCase):
    def test_fetch_no_maximo_uma_vez_por_minuto(self):
        from unittest import mock
        import scripts.mcp_pos_grafo.decisoes as dec
        relogio = [1000.0]
        chamadas = []

        def falso_run(cmd, **kw):
            chamadas.append(cmd[1])
            return subprocess.CompletedProcess(cmd, 0, stdout=HISTORICO, stderr="")

        dec._ultimo_fetch[0] = 0.0
        with mock.patch.object(dec.subprocess, "run", side_effect=falso_run):
            for dt in (0, 10, 59, 61):
                relogio[0] = 1000.0 + dt
                self.assertIn("D-070", dec.ler_historico(agora=lambda: relogio[0]))
        self.assertEqual(chamadas.count("fetch"), 2)
        self.assertEqual(chamadas.count("show"), 4)


class TestDocumentacao(unittest.TestCase):
    def test_claude_md_e_agents_md_mandam_buscar_no_grafo(self):
        for arq in ("CLAUDE.md", "AGENTS.md"):
            texto = (AQUI.parent / arq).read_text(encoding="utf-8")
            self.assertIn("buscar_decisoes", texto, arq)
            self.assertIn("D-103", texto, arq)
