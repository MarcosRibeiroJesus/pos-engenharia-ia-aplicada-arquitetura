"""Configuração do harness: modo assistido ou não assistido e liga/desliga das funções (menu)."""
from __future__ import annotations

import io
import os
from contextlib import redirect_stdout

from comum import *  # noqa: F401,F403

import configuracao as cfg  # noqa: E402

HOOKS = AQUI.parent / ".claude" / "hooks"


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.raiz = Path(self._tmp.name)
        (self.raiz / "harness").mkdir()
        self._env = {k: os.environ.pop(k, None) for k in ("HARNESS_MODO",)}

    def tearDown(self):
        for k, v in self._env.items():
            if v is not None:
                os.environ[k] = v
        self._tmp.cleanup()

    def cli(self, *args: str) -> tuple[int, str]:
        saida = io.StringIO()
        with redirect_stdout(saida):
            codigo = cfg.main(["--raiz", str(self.raiz), *args])
        return codigo, saida.getvalue()


class TestPadrao(Base):
    def test_sem_arquivo_o_modo_e_nao_assistido_e_tudo_ligado(self):
        c = cfg.carregar(self.raiz)
        self.assertEqual(c["modo"], "nao-assistido")  # D-047 e D-100: execução autônoma é o padrão
        self.assertTrue(all(c["funcoes"][n] for n in cfg.FUNCOES))

    def test_toda_funcao_tem_descricao_e_hook_que_existe(self):
        for nome, f in cfg.FUNCOES.items():
            self.assertTrue(f["descricao"], nome)
            self.assertTrue((HOOKS / f"{f['hook']}.py").exists(), f"{nome}: hook {f['hook']} não existe")

    def test_todo_hook_do_settings_esta_no_menu(self):
        settings = (AQUI.parent / ".claude" / "settings.json").read_text(encoding="utf-8")
        hooks = set(re.findall(r"\.claude/hooks/(\w+)\.py", settings))
        self.assertEqual(hooks, {f["hook"] for f in cfg.FUNCOES.values()})

    def test_arquivo_quebrado_nao_desliga_nada(self):
        (self.raiz / "harness" / cfg.LOCAL).write_text("{quebrado", encoding="utf-8")
        self.assertTrue(cfg.ativo("gate_pergunta", self.raiz))


class TestLigaDesliga(Base):
    def test_desativar_grava_no_arquivo_local_e_nao_no_do_repo(self):
        self.assertEqual(self.cli("desativar", "rtk_rewrite")[0], 0)
        self.assertFalse(cfg.ativo("rtk_rewrite", self.raiz))
        self.assertTrue((self.raiz / "harness" / cfg.LOCAL).exists())
        self.assertFalse((self.raiz / "harness" / cfg.REPO).exists())
        self.cli("ativar", "rtk_rewrite")
        self.assertTrue(cfg.ativo("rtk_rewrite", self.raiz))

    def test_repo_grava_o_padrao_versionado_e_local_prevalece(self):
        self.cli("desativar", "registrar_uso", "--repo")
        self.assertFalse(cfg.ativo("registrar_uso", self.raiz))
        self.cli("ativar", "registrar_uso")
        self.assertTrue(cfg.ativo("registrar_uso", self.raiz))

    def test_funcao_travada_nao_desliga(self):
        for nome in ("gate_sdd", "gate_execucao"):
            codigo, saida = self.cli("desativar", nome)
            self.assertEqual(codigo, 2)
            self.assertIn("travada", saida)
            self.assertTrue(cfg.ativo(nome, self.raiz))

    def test_travada_ignorada_mesmo_se_editada_a_mao(self):
        (self.raiz / "harness" / cfg.LOCAL).write_text('{"funcoes": {"gate_sdd": false}}', encoding="utf-8")
        self.assertTrue(cfg.ativo("gate_sdd", self.raiz))

    def test_funcao_desconhecida_e_erro_que_orienta(self):
        codigo, saida = self.cli("desativar", "nao_existe")
        self.assertEqual(codigo, 2)
        self.assertIn("gate_pergunta", saida)

    def test_ativo_responde_pelo_codigo_de_saida(self):
        self.assertEqual(self.cli("ativo", "gate_entrega")[0], 0)
        self.cli("desativar", "gate_entrega")
        self.assertEqual(self.cli("ativo", "gate_entrega")[0], 1)

    def test_restaurar_apaga_so_o_local(self):
        self.cli("desativar", "gate_entrega")
        self.cli("restaurar")
        self.assertTrue(cfg.ativo("gate_entrega", self.raiz))


class TestModo(Base):
    def test_trocar_o_modo(self):
        self.cli("modo", "assistido")
        self.assertEqual(cfg.modo(self.raiz), "assistido")
        self.assertEqual(self.cli("modo")[1].strip(), "assistido")
        self.assertEqual(self.cli("modo", "qualquer")[0], 2)

    def test_variavel_de_ambiente_prevalece(self):
        self.cli("modo", "assistido")
        os.environ["HARNESS_MODO"] = "nao-assistido"
        self.assertEqual(cfg.modo(self.raiz), "nao-assistido")

    def test_confirmacoes_so_valem_no_modo_assistido(self):
        for acao in cfg.CONFIRMACOES:
            self.assertFalse(cfg.confirmar(acao, self.raiz), acao)
        self.cli("modo", "assistido")
        for acao in cfg.CONFIRMACOES:
            self.assertTrue(cfg.confirmar(acao, self.raiz), acao)
        self.cli("desativar", "confirmar_push")
        self.assertFalse(cfg.confirmar("confirmar_push", self.raiz))
        self.assertEqual(self.cli("confirmar", "pausar_entre_tarefas")[0], 0)

    def test_mostrar_lista_modo_funcoes_e_travas(self):
        saida = self.cli("mostrar")[1]
        self.assertIn("nao-assistido", saida)
        for nome in (*cfg.FUNCOES, *cfg.CONFIRMACOES):
            self.assertIn(nome, saida)
        self.assertIn("travada", saida)
        dados = json.loads(self.cli("mostrar", "--json")[1])
        self.assertEqual(dados["modo"], "nao-assistido")


class TestMenu(Base):
    def menu(self, teclas: list[str]) -> str:
        entradas = iter(teclas)
        saida = io.StringIO()
        with redirect_stdout(saida):
            cfg.menu(self.raiz, entrada=lambda _="": next(entradas))
        return saida.getvalue()

    def test_menu_troca_modo_desliga_funcao_e_salva(self):
        numero = str(list(cfg.FUNCOES).index("rtk_rewrite") + 1)
        self.menu(["m", numero, "s"])
        self.assertEqual(cfg.modo(self.raiz), "assistido")
        self.assertFalse(cfg.ativo("rtk_rewrite", self.raiz))

    def test_menu_sair_sem_salvar_nao_grava(self):
        self.menu(["m", "q"])
        self.assertFalse((self.raiz / "harness" / cfg.LOCAL).exists())

    def test_menu_nao_desliga_travada_e_ignora_tecla_invalida(self):
        numero = str(list(cfg.FUNCOES).index("gate_sdd") + 1)
        saida = self.menu([numero, "zz", "s"])
        self.assertIn("travada", saida)
        self.assertTrue(cfg.ativo("gate_sdd", self.raiz))

    def test_menu_liga_confirmacao_pela_letra(self):
        letra = cfg.LETRAS[list(cfg.CONFIRMACOES).index("confirmar_commit")]
        self.menu(["m", letra, "s"])
        self.assertFalse(cfg.confirmar("confirmar_commit", self.raiz))
        self.assertTrue(cfg.confirmar("confirmar_push", self.raiz))


class TestHooks(Base):
    """Os hooks respeitam a configuração lida da raiz do projeto (CLAUDE_PROJECT_DIR)."""

    def rodar(self, hook: str, entrada: dict) -> str:
        env = {**os.environ, "CLAUDE_PROJECT_DIR": str(self.raiz)}
        return subprocess.run([sys.executable, str(HOOKS / f"{hook}.py")], input=json.dumps(entrada),
                              capture_output=True, text=True, env=env, timeout=30).stdout

    PERGUNTA_RUIM = {"tool_name": "AskUserQuestion",
                     "tool_input": {"questions": [{"question": "Qual?", "header": "x", "options": [{"label": "a"}]}]}}

    def test_hook_desligado_nao_faz_nada(self):
        self.assertIn("deny", self.rodar("gate_pergunta", self.PERGUNTA_RUIM))
        self.cli("desativar", "gate_pergunta")
        self.assertEqual(self.rodar("gate_pergunta", self.PERGUNTA_RUIM), "")

    def test_assistido_pede_confirmacao_de_commit_e_push(self):
        commit = {"tool_name": "Bash", "tool_input": {"command": "git commit -m x"}, "cwd": str(self.raiz)}
        push = {"tool_name": "Bash", "tool_input": {"command": "git push origin harness/x"}, "cwd": str(self.raiz)}
        self.assertEqual(self.rodar("gate_execucao", commit), "")
        self.cli("modo", "assistido")
        for entrada in (commit, push):
            saida = json.loads(self.rodar("gate_execucao", entrada))
            self.assertEqual(saida["hookSpecificOutput"]["permissionDecision"], "ask")
        self.assertEqual(self.rodar("gate_execucao", {"tool_input": {"command": "git status"}}), "")

    def test_assistido_nao_afrouxa_o_que_e_proibido(self):
        self.cli("modo", "assistido")
        forca = {"tool_name": "Bash", "tool_input": {"command": "git push --force origin x"}, "cwd": "."}
        self.assertEqual(json.loads(self.rodar("gate_execucao", forca))["hookSpecificOutput"]["permissionDecision"], "deny")

    PERGUNTA_SEGUIR = {"tool_name": "AskUserQuestion", "tool_input": {"questions": [{
        "question": "Boa prática: revisão humana no modo assistido. Tarefa T010 pronta. Posso seguir para a próxima tarefa?",
        "header": "Seguir", "options": [{"label": "Sim", "description": "segue para a T011"},
                                        {"label": "Não", "description": "para aqui para você revisar"}]}]}}

    def test_pausa_do_modo_assistido_passa_pelo_gate_da_d100(self):
        # Não assistido: a D-100 nega pedir licença para continuar.
        self.assertIn("D-100", self.rodar("gate_pergunta", self.PERGUNTA_SEGUIR))
        # Assistido com pausa entre tarefas: a pausa é o que o dono pediu.
        self.cli("modo", "assistido")
        self.assertEqual(self.rodar("gate_pergunta", self.PERGUNTA_SEGUIR), "")
        # Assistido sem a pausa: volta a valer a D-100.
        self.cli("desativar", "pausar_entre_tarefas")
        self.assertIn("D-100", self.rodar("gate_pergunta", self.PERGUNTA_SEGUIR))

    def test_assistido_nao_dispensa_o_formato_da_pergunta(self):
        self.cli("modo", "assistido")
        self.assertIn("deny", self.rodar("gate_pergunta", self.PERGUNTA_RUIM))

    def test_gate_pr_aberto_desligavel(self):
        self.assertIn("gate_pr_aberto", cfg.FUNCOES)
        self.assertIsNone(cfg.FUNCOES["gate_pr_aberto"]["travada"])
        self.cli("desativar", "gate_pr_aberto")
        self.assertEqual(self.rodar("gate_pr_aberto", {"hook_event_name": "Stop", "cwd": str(self.raiz)}), "")

    def test_assistido_pede_confirmacao_de_delegacao(self):
        self.cli("modo", "assistido")
        saida = self.rodar("gate_delegacao", {"tool_name": "Agent", "cwd": str(self.raiz),
                                              "tool_input": {"subagent_type": "Explore", "prompt": "ache x"}})
        self.assertIn('"ask"', saida)
