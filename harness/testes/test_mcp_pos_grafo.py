"""Testes de contrato e unidade do Grafo de Conhecimento da Pós + Servidor MCP (D-001)."""

from __future__ import annotations

import io
import json
import os
import pathlib
import sys
import tempfile
import unittest
import zlib
from unittest import mock

RAIZ = pathlib.Path(__file__).resolve().parents[2]
if str(RAIZ) not in sys.path:
    sys.path.insert(0, str(RAIZ))

from scripts.mcp_pos_grafo.extrator import (
    construir_grafo_local,
    embedding_local,
    extrair_conceitos,
    extrair_texto_pdf_fallback,
    similaridade_cosseno,
)
from scripts.mcp_pos_grafo.grafo_motor import MotorGrafoPos
from scripts.mcp_pos_grafo.servidor_mcp import TOOLS_MCP, ServidorMCPPosGrafo


class TestMcpPosGrafo(unittest.TestCase):
    """Verifica privacidade (.gitignore), correção fonética, extrator e as 4 tools MCP."""

    def test_gitignore_protege_material_privado_e_volume_neo4j(self) -> None:
        gitignore = (RAIZ / ".gitignore").read_text(encoding="utf-8")
        entradas_obrigatorias = [
            "docs/curso/pos-legendas/",
            "docs/curso/pos-pdfs/",
            "docs/curso/pos-resumos/",
            "docs/pos-archs/",
            ".neo4j-data/",
        ]
        for entrada in entradas_obrigatorias:
            self.assertIn(
                entrada,
                gitignore,
                f"Entrada de privacidade ausente no .gitignore (D-001/D-079): {entrada}",
            )

    def test_correcao_fonetica_e_embeddings_locais_deterministicos(self) -> None:
        fala_distorcida = (
            "no nosso model contestprotocol service aqui é bem legal esse repositório, "
            "ou até o model Context PROROCON e o ossom MCP com Verdácio"
        )
        conceitos = extrair_conceitos(fala_distorcida)
        ids = {c["id"] for c in conceitos}
        urls = {c["url"] for c in conceitos}
        self.assertIn("repo-mcp-servers", ids)
        self.assertIn("https://github.com/modelcontextprotocol/servers/", urls)
        self.assertIn("repo-awesome-mcp-servers", ids)
        self.assertIn("tool-verdaccio", ids)

        emb1 = embedding_local("servidor MCP com transporte stdio e Neo4j")
        emb2 = embedding_local("servidor MCP com transporte stdio e grafo Neo4j")
        self.assertEqual(len(emb1), 64)
        self.assertGreater(similaridade_cosseno(emb1, emb2), 0.75)

    def test_ingestao_sintetica_e_quatro_tools_mcp_jsonrpc(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            raiz_tmp = pathlib.Path(tmp)
            dir_leg = raiz_tmp / "pos-legendas"
            dir_res = raiz_tmp / "pos-resumos"
            dir_pdf = raiz_tmp / "pos-pdfs" / "03-mcp"
            dir_leg.mkdir(parents=True)
            dir_res.mkdir(parents=True)
            dir_pdf.mkdir(parents=True)

            # Fixture sintética de resumo Markdown
            resumo_md = (
                "# Disciplina 03\n\n"
                "### Aula 06 · Sistema de arquivos com MCP (Módulo 02, videoaula 05)\n\n"
                "- O instrutor apresenta o Servidor de file system oficial do Model Context Protocol "
                "e explora LangChain.js com Neo4j.\n"
            )
            (dir_res / "03-mcp-sintetico.md").write_text(resumo_md, encoding="utf-8")

            # Fixture sintética de legenda VTT com distorção fonética e timestamps
            vtt_texto = (
                "WEBVTT\n\n"
                "00:00:10.000 --> 00:00:25.000\n"
                "Vamos integrar o LangChain.js com o nosso banco de dados.\n\n"
                "00:00:33.000 --> 00:00:44.000\n"
                "Olha aqui no nosso model contestprotocol service quantas ferramentas oficiais existem.\n"
            )
            (dir_leg / "m03-aula06.vtt").write_text(vtt_texto, encoding="utf-8")

            motor = MotorGrafoPos(
                raiz_curso=raiz_tmp,
                caminho_cache=raiz_tmp / ".neo4j-data" / "grafo_pos.json",
                neo4j_http_url="http://127.0.0.1:1/offline",
            )
            grafo = motor.ingerir(sincronizar_neo4j=False)
            self.assertEqual(grafo["estatisticas"]["disciplinas"], 1)
            self.assertEqual(grafo["estatisticas"]["aulas"], 1)
            self.assertGreaterEqual(grafo["estatisticas"]["trechos_legenda"], 1)

            servidor = ServidorMCPPosGrafo(motor=motor)

            # 1. Negociação de protocolo 2026-07-28 e lane 2025-11-25
            resp_init = servidor.processar_mensagem_jsonrpc(
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {"protocolVersion": "2026-07-28"},
                }
            )
            self.assertEqual(resp_init["result"]["protocolVersion"], "2026-07-28")

            # 2. Contrato das 4 tools (additionalProperties: false e descrição em 4 partes)
            self.assertEqual(len(TOOLS_MCP), 4)
            for tool in TOOLS_MCP:
                self.assertIs(tool["inputSchema"].get("additionalProperties"), False)
                desc = tool["description"]
                self.assertIn("O que faz:", desc)
                self.assertIn("Quando usar:", desc)
                self.assertIn("Quando NÃO usar:", desc)
                self.assertIn("Unidades de entrada/saída:", desc)

            # 3. Tool localizar_aula_por_termo_ou_link
            resp_loc = servidor.chamar_ferramenta(
                "localizar_aula_por_termo_ou_link",
                {"termo": "https://github.com/modelcontextprotocol/servers/"},
            )
            self.assertFalse(resp_loc["isError"])
            dados_loc = resp_loc["structuredContent"]
            self.assertGreaterEqual(dados_loc["total_ocorrencias"], 1)
            self.assertEqual(dados_loc["ocorrencias"][0]["disciplina"], "D03")
            self.assertEqual(dados_loc["ocorrencias"][0]["aula"], 6)

            # 4. Tool buscar_conteudo_pos
            resp_busca = servidor.chamar_ferramenta(
                "buscar_conteudo_pos",
                {"consulta": "file system oficial Model Context Protocol LangChain", "disciplina": "D03"},
            )
            self.assertFalse(resp_busca["isError"])
            self.assertGreaterEqual(resp_busca["structuredContent"]["total_encontrado"], 1)

            # 5. Tool obter_contexto_aula
            resp_ctx = servidor.chamar_ferramenta(
                "obter_contexto_aula",
                {"disciplina": "D03", "aula": 6, "timestamp_foco": "00:00:35"},
            )
            self.assertFalse(resp_ctx["isError"])
            self.assertEqual(resp_ctx["structuredContent"]["aula"]["numero"], 6)

            # 6. Tool consultar_grafo_cypher bloqueia escrita (CREATE/DELETE) com isError: true
            resp_cypher_erro = servidor.chamar_ferramenta(
                "consultar_grafo_cypher",
                {"cypher": "CREATE (n:Conceito {id: 'hack'}) RETURN n"},
            )
            self.assertTrue(resp_cypher_erro["isError"])
            self.assertEqual(
                resp_cypher_erro["structuredContent"]["categoria"],
                "escrita_proibida",
            )

            # 7. Tool consultar_grafo_cypher aceita leitura (MATCH ... RETURN ...)
            resp_cypher_ok = servidor.chamar_ferramenta(
                "consultar_grafo_cypher",
                {"cypher": "MATCH (a:Aula) RETURN a"},
            )
            self.assertFalse(resp_cypher_ok["isError"])

    def test_neo4j_auth_compartilhada_sem_padrao_publico(self) -> None:
        compose = (RAIZ / "scripts" / "mcp_pos_grafo" / "docker-compose.yml").read_text(encoding="utf-8")
        # Compose restringe portas ao loopback e exige NEO4J_AUTH do ambiente (sem senha padrão pública)
        self.assertIn('"127.0.0.1:7474:7474"', compose)
        self.assertIn('"127.0.0.1:7687:7687"', compose)
        self.assertIn("NEO4J_AUTH=${NEO4J_AUTH:?", compose)
        self.assertNotIn("NEO4J_AUTH=${NEO4J_AUTH:-", compose)

        with tempfile.TemporaryDirectory() as tmp:
            raiz_tmp = pathlib.Path(tmp)
            # Sem NEO4J_AUTH no ambiente: motor não usa credencial padrão pública
            with mock.patch.dict(os.environ, {}, clear=True):
                motor_sem_auth = MotorGrafoPos(
                    raiz_curso=raiz_tmp,
                    caminho_cache=raiz_tmp / "grafo_pos.json",
                )
                self.assertEqual(motor_sem_auth.neo4j_auth, "")
                status = motor_sem_auth.sincronizar_com_neo4j()
                self.assertFalse(status["sincronizado"])
                self.assertIn("NEO4J_AUTH", status["mensagem"])

            # Com NEO4J_AUTH no ambiente: motor lê exatamente a mesma variável usada pelo Compose
            cred_sintetica = "neo4j/credencial_sintetica_teste"
            with mock.patch.dict(os.environ, {"NEO4J_AUTH": cred_sintetica}, clear=True):
                motor_com_auth = MotorGrafoPos(
                    raiz_curso=raiz_tmp,
                    caminho_cache=raiz_tmp / "grafo_pos.json",
                )
                self.assertEqual(motor_com_auth.neo4j_auth, cred_sintetica)

    def test_rodar_stdio_isola_falhas_e_preserva_mensagens_seguintes(self) -> None:
        motor = mock.MagicMock()
        motor.buscar_conteudo_pos.side_effect = RuntimeError("falha simulada no motor")
        servidor = ServidorMCPPosGrafo(motor=motor)

        entrada = "\n".join(
            [
                "{json-quebrado",
                json.dumps([1, 2, 3]),
                json.dumps({"jsonrpc": "2.0", "id": 10, "method": "tools/call", "params": "invalido"}),
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 11,
                        "method": "tools/call",
                        "params": {"name": "buscar_conteudo_pos", "arguments": "nao-e-objeto"},
                    }
                ),
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 12,
                        "method": "tools/call",
                        "params": {"name": "obter_contexto_aula", "arguments": {"disciplina": "D03", "aula": "abc"}},
                    }
                ),
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": 13,
                        "method": "tools/call",
                        "params": {"name": "buscar_conteudo_pos", "arguments": {"consulta": "mcp"}},
                    }
                ),
                json.dumps({"jsonrpc": "2.0", "id": 14, "method": "ping"}),
            ]
        ) + "\n"

        saida = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO(entrada)), mock.patch("sys.stdout", saida):
            servidor.rodar_stdio()

        respostas = [json.loads(linha) for linha in saida.getvalue().splitlines() if linha.strip()]
        self.assertEqual(len(respostas), 7)

        # 1. JSON inválido preservado (-32700)
        self.assertEqual(respostas[0]["error"]["code"], -32700)
        self.assertIsNone(respostas[0]["id"])
        # 2. Envelope não-objeto (-32600)
        self.assertEqual(respostas[1]["error"]["code"], -32600)
        # 3. params não-objeto (-32602)
        self.assertEqual(respostas[2]["id"], 10)
        self.assertEqual(respostas[2]["error"]["code"], -32602)
        # 4. arguments não-objeto (-32602)
        self.assertEqual(respostas[3]["id"], 11)
        self.assertEqual(respostas[3]["error"]["code"], -32602)
        # 5. Argumento inteiro inválido -> erro estruturado da tool (isError: true)
        self.assertEqual(respostas[4]["id"], 12)
        self.assertTrue(respostas[4]["result"]["isError"])
        self.assertEqual(respostas[4]["result"]["structuredContent"]["categoria"], "parametro_invalido")
        # 6. Exceção inesperada no motor -> erro interno JSON-RPC (-32603) sem matar o loop
        self.assertEqual(respostas[5]["id"], 13)
        self.assertEqual(respostas[5]["error"]["code"], -32603)
        # 7. Requisição seguinte processada normalmente
        self.assertEqual(respostas[6], {"jsonrpc": "2.0", "id": 14, "result": {}})

    def test_indice_csv_completa_titulos_modulos_txt_e_aulas_sem_legenda(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            raiz_tmp = pathlib.Path(tmp)
            dir_leg = raiz_tmp / "pos-legendas"
            dir_res = raiz_tmp / "pos-resumos"
            dir_pdf = raiz_tmp / "pos-pdfs"
            dir_leg.mkdir(parents=True)
            dir_res.mkdir(parents=True)
            dir_pdf.mkdir(parents=True)

            # CSV com BOM UTF-8, acento em NFD e aula SEM LEGENDA (como D05-D07 reais)
            indice_csv = (
                "\ufeffarquivo,disciplina,aula,descricao,id_video,status\n"
                "m05-aula01,Ferramentas de IA para UX e UI,02 Videoaula 01,"
                "MO\u0301DULO 01 - DESIGN DE FLUXOS LO\u0301GICOS,vid1,OK\n"
                "m05-aula02,Ferramentas de IA para UX e UI,03 Videoaula 01,"
                "MÓDULO 02 - INTERFACES COM PLAYWRIGHT,vid2,OK\n"
                "m06-aula28,Ferramentas de IA para DevOps,10 Videoaula 02,"
                "MÓDULO 09 - GESTÃO FINANCEIRA CLOUD COM IA (PT-2),vid3,SEM LEGENDA\n"
            )
            (dir_leg / "indice.csv").write_text(indice_csv, encoding="utf-8")

            # m05-aula01 com .vtt; m05-aula02 apenas com .txt; m06-aula28 sem arquivo
            (dir_leg / "m05-aula01.vtt").write_text(
                "WEBVTT\n\n00:00:01.000 --> 00:00:12.000\nRefinando fluxos com Figma e SKILL.md.\n",
                encoding="utf-8",
            )
            (dir_leg / "m05-aula02.txt").write_text(
                "Testando componentes acessíveis de UI com Playwright de ponta a ponta.\n",
                encoding="utf-8",
            )

            grafo = construir_grafo_local(raiz_tmp)
            aulas_por_id = {a["id"]: a for a in grafo["aulas"]}

            self.assertIn("aula:D05:01", aulas_por_id)
            self.assertEqual(aulas_por_id["aula:D05:01"]["modulo"], "Módulo 01")
            self.assertIn("Design de Fluxos Lógicos", aulas_por_id["aula:D05:01"]["titulo"])
            self.assertNotIn("Disciplina 05", aulas_por_id["aula:D05:01"]["titulo"])

            # Fallback .txt quando não há .vtt correspondente
            self.assertIn("aula:D05:02", aulas_por_id)
            self.assertEqual(aulas_por_id["aula:D05:02"]["modulo"], "Módulo 02")
            trechos_a02 = [t for t in grafo["trechos_legenda"] if t["aula_id"] == "aula:D05:02"]
            self.assertEqual(len(trechos_a02), 1)
            self.assertIn("tool-playwright", trechos_a02[0]["conceitos"])

            # Aula registrada em indice.csv mesmo quando status = SEM LEGENDA
            self.assertIn("aula:D06:28", aulas_por_id)
            self.assertEqual(aulas_por_id["aula:D06:28"]["modulo"], "Módulo 09")
            self.assertIn("SEM LEGENDA", aulas_por_id["aula:D06:28"]["metadados"])

    def test_extrator_pdf_decodifica_octal_filtra_binario_e_gera_arestas(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            raiz_tmp = pathlib.Path(tmp)
            dir_pdf = raiz_tmp / "pos-pdfs" / "03-mcp"
            dir_pdf.mkdir(parents=True)

            stream_binario = zlib.compress(b"(\x00\x02\xff\x8a\x1b\x03\x99\xaa)" * 12)
            stream_texto = zlib.compress(
                b"(pt-BR) Tj (Introdu\\347\\343o ao Model Context Protocol com LangGraph e Neo4j) Tj (en-GB) Tj"
            )
            pdf_sintetico = (
                b"%PDF-1.4\n1 0 obj\n<< /Length 10 >>\nstream\n"
                + stream_binario
                + b"\nendstream\nendobj\n2 0 obj\n<< /Length 20 >>\nstream\n"
                + stream_texto
                + b"\nendstream\nendobj\n%%EOF\n"
            )
            arq_pdf = dir_pdf / "38-material-autoral.pdf"
            arq_pdf.write_bytes(pdf_sintetico)

            with mock.patch.dict("sys.modules", {"pypdf": None}):
                paginas = extrair_texto_pdf_fallback(arq_pdf)
                self.assertEqual(len(paginas), 1)
                self.assertIn("Introdução ao Model Context Protocol", paginas[0]["texto"])
                self.assertNotIn("\\347", paginas[0]["texto"])
                self.assertNotIn("pt-BR", paginas[0]["texto"])

                grafo = construir_grafo_local(raiz_tmp)

            tipos_arestas = {a["tipo"] for a in grafo["arestas"]}
            self.assertIn("TEM_MATERIAL", tipos_arestas)
            self.assertIn("TEM_PAGINA", tipos_arestas)
            arestas_pdf_conceito = [
                a
                for a in grafo["arestas"]
                if a["tipo"] == "MENCIONA_CONCEITO" and a["origem"].startswith("pdf:D03:")
            ]
            self.assertGreaterEqual(len(arestas_pdf_conceito), 1)

    def test_sincronizar_com_neo4j_completo_e_fallback_cypher_pdfs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            raiz_tmp = pathlib.Path(tmp)
            dir_leg = raiz_tmp / "pos-legendas"
            dir_pdf = raiz_tmp / "pos-pdfs" / "03-mcp"
            dir_leg.mkdir(parents=True)
            dir_pdf.mkdir(parents=True)

            (dir_leg / "m03-aula01.vtt").write_text(
                "WEBVTT\n\n"
                "00:00:01.000 --> 00:00:20.000\nPrimeiro trecho sobre Neo4j.\n\n"
                "00:00:50.000 --> 00:01:10.000\nSegundo trecho sobre LangGraph.\n",
                encoding="utf-8",
            )
            stream_texto = zlib.compress(
                b"(Guia completo de servidores MCP com Fastify e Neo4j em producao) Tj"
            )
            (dir_pdf / "37-leitura.pdf").write_bytes(
                b"%PDF-1.4\nstream\n" + stream_texto + b"\nendstream\n%%EOF\n"
            )

            motor = MotorGrafoPos(
                raiz_curso=raiz_tmp,
                caminho_cache=raiz_tmp / ".neo4j-data" / "grafo_pos.json",
                neo4j_http_url="http://127.0.0.1:7474/db/neo4j/tx/commit",
                neo4j_auth="neo4j/credencial_sintetica_teste",
            )
            with mock.patch.dict("sys.modules", {"pypdf": None}):
                motor.ingerir(sincronizar_neo4j=False)

            chamadas_cypher: list[str] = []

            def capturar_http(statements: list[dict], timeout: float = 30.0) -> dict:
                for st in statements:
                    chamadas_cypher.append(st["statement"])
                return {"results": [], "errors": []}

            with mock.patch.object(motor, "_executar_cypher_http", side_effect=capturar_http):
                status = motor.sincronizar_com_neo4j()

            self.assertTrue(status["sincronizado"])
            cypher_total = "\n".join(chamadas_cypher)
            self.assertIn("CREATE CONSTRAINT", cypher_total)
            self.assertIn(":MaterialPDF", cypher_total)
            self.assertIn(":PaginaPDF", cypher_total)
            self.assertIn(":TEM_MATERIAL", cypher_total)
            self.assertIn(":TEM_PAGINA", cypher_total)
            self.assertIn(":PROXIMO_TRECHO", cypher_total)
            self.assertIn("n.conceitos = a.conceitos", cypher_total)
            self.assertNotIn("n.Conceitos", cypher_total)

            # Fallback offline de consultar_grafo_cypher cobre MaterialPDF e PaginaPDF
            motor_offline = MotorGrafoPos(
                raiz_curso=raiz_tmp,
                caminho_cache=raiz_tmp / ".neo4j-data" / "grafo_pos.json",
                neo4j_http_url="http://127.0.0.1:1/offline",
            )
            res_mat = motor_offline.consultar_grafo_cypher("MATCH (m:MaterialPDF) RETURN m")
            self.assertFalse(res_mat["isError"])
            self.assertEqual(len(res_mat["linhas"]), 1)

            res_pag = motor_offline.consultar_grafo_cypher("MATCH (p:PaginaPDF) RETURN p")
            self.assertFalse(res_pag["isError"])
            self.assertEqual(len(res_pag["linhas"]), 1)

            arq_cypher = RAIZ / "scripts" / "mcp_pos_grafo" / "consultas_exemplo.cypher"
            self.assertTrue(arq_cypher.exists(), "consultas_exemplo.cypher deve existir para o Neo4j for VS Code")


if __name__ == "__main__":
    unittest.main()
