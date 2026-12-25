"""Assunto: manifesto de estado dos subagentes e retomada depois de uma queda (D-117).

O coordenador grava o estado de cada tarefa delegada em `harness/manifestos/<chave>.json`, repassa
o manifesto a cada especialista e, depois de um crash, retoma só o que falta, sem repetir trabalho.
Os testes usam um repositório git temporário com `harness/estado.json` e `tasks.md` sintéticos.
"""
from __future__ import annotations

import os
import threading
import time

from comum import *  # noqa: F401,F403
import manifesto as man  # noqa: E402

CHAVE = "99-demo"
TASKS = """# Tarefas
- [ ] T001 [operador-harness] Primeira tarefa
- [ ] T002 [engenheiro-terraform] Segunda tarefa
- [ ] T003 [engenheiro-seguranca] Terceira tarefa
- [ ] T004 [DONO] Aprovar o apply na conta real
- [ ] T005 [BLOQUEADO: revisão] [operador-harness] Quinta tarefa
"""


def repo(tmp: Path) -> Path:
    raiz = tmp / "r"
    (raiz / "harness").mkdir(parents=True)
    (raiz / "specs" / CHAVE).mkdir(parents=True)
    sh(tmp, "git", "init", "-q", str(raiz))
    for k, v in (("user.email", "t@t"), ("user.name", "t"), ("commit.gpgsign", "false")):
        sh(raiz, "git", "config", k, v)
    est = {"versao": 1, "fases": estado.carregar()["fases"],
           "projetos": [{"chave": CHAVE, "specs": f"specs/{CHAVE}/", "fase": "implementar", "branch": "b",
                         "pastas": ["x/"], "tipo": "arquitetura", "titulo": "t", "disciplina": "99"}]}
    (raiz / "harness" / "estado.json").write_text(json.dumps(est), encoding="utf-8")
    (raiz / "specs" / CHAVE / "tasks.md").write_text(TASKS, encoding="utf-8")
    sh(raiz, "git", "add", "-A")
    sh(raiz, "git", "commit", "-q", "-m", "base")
    return raiz


def commitar_tarefa(raiz: Path, tarefa: str, so_codigo: bool = False) -> str:
    """Simula o commit de uma tarefa como a skill executar-tarefas faz: código + [x] no tasks.md (+ manifesto)."""
    (raiz / f"{tarefa}.txt").write_text(tarefa, encoding="utf-8")
    md = raiz / "specs" / CHAVE / "tasks.md"
    md.write_text(md.read_text(encoding="utf-8").replace(f"- [ ] {tarefa}", f"- [x] {tarefa}"), encoding="utf-8")
    if so_codigo:
        sh(raiz, "git", "add", f"{tarefa}.txt", str(md.relative_to(raiz)))
    else:
        sh(raiz, "git", "add", "-A")
    sh(raiz, "git", "commit", "-q", "-m", f"feat({CHAVE}): {tarefa} entrega")
    return sh(raiz, "git", "rev-parse", "HEAD").strip()


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.raiz = repo(Path(self._tmp.name))

    def tearDown(self):
        self._tmp.cleanup()

    def dados(self) -> dict:
        return man.carregar(self.raiz, CHAVE)


class TestLocalConhecido(Base):
    def test_fica_em_harness_manifestos_por_chave(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        arq = self.raiz / "harness" / "manifestos" / f"{CHAVE}.json"
        self.assertTrue(arq.exists())
        d = json.loads(arq.read_text(encoding="utf-8"))
        self.assertEqual(d["versao"], 1)
        self.assertEqual(d["tarefas"]["T001"]["status"], "em_andamento")
        self.assertEqual(d["tarefas"]["T001"]["especialista"], "operador-harness")

    def test_chave_e_tarefa_invalidas_sao_recusadas(self):
        with self.assertRaises(man.ErroManifesto):
            man.iniciar(self.raiz, "../fora", "T001", "x")
        with self.assertRaises(man.ErroManifesto):
            man.iniciar(self.raiz, CHAVE, "tarefa1", "x")

    def test_lock_e_temporario_ficam_fora_do_git(self):
        regras = (AQUI.parent / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("harness/manifestos/.*.lock", regras)
        self.assertIn("harness/manifestos/.*.tmp", regras)


class TestCicloDaTarefa(Base):
    def test_iniciar_progresso_concluir(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness", briefing="briefing")
        man.progresso(self.raiz, CHAVE, "T001", "falta o teste de borda", arquivos=["a.py"], fatos=["usa porta 8080"])
        man.entregar(self.raiz, CHAVE, "T001", "rascunho", arquivos=["b.py"])
        c = commitar_tarefa(self.raiz, "T001")
        man.concluir(self.raiz, CHAVE, "T001", c, "entregou a primeira")
        t = self.dados()["tarefas"]["T001"]
        self.assertEqual(t["status"], "concluida")
        self.assertEqual(t["commit"], c[:12])
        self.assertEqual(t["arquivos"], ["a.py", "b.py"])
        self.assertEqual(t["fatos"], ["usa porta 8080"])
        self.assertNotIn("pendente", t)
        self.assertEqual(len(t["briefing_sha"]), 12)

    def test_nao_redelega_tarefa_concluida(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.concluir(self.raiz, CHAVE, "T001", commitar_tarefa(self.raiz, "T001"), "ok")
        with self.assertRaises(man.TarefaConcluida):
            man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        self.assertEqual(man.main(["iniciar", CHAVE, "T001", "--especialista", "x"], raiz=self.raiz), 3)

    def test_nova_tentativa_conta_e_guarda_o_ponto_de_parada(self):
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        man.falhar(self.raiz, CHAVE, "T002", "teste vermelho no módulo de rede", pendente="corrigir o módulo de rede")
        t = man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        self.assertEqual(t["tentativas"], 2)
        self.assertEqual(t["pendente"], "corrigir o módulo de rede")

    def test_bloquear(self):
        man.iniciar(self.raiz, CHAVE, "T003", "engenheiro-seguranca")
        self.assertEqual(man.falhar(self.raiz, CHAVE, "T003", "depende do dono", bloquear=True)["status"], "bloqueada")


class TestSemSegredo(Base):
    def test_recusa_link_de_sessao_e_segredos(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        # montados em tempo de execução: o arquivo não pode conter um link de sessão nem um segredo literal
        # (test_links_de_sessao e gitleaks varrem os arquivos rastreados)
        link = "https://claude" + ".ai/code/" + "session_" + "abc"
        aws = "AK" + "IA" + "ABCDEFGHIJKLMNOP"
        for ruim in (f"veja {link}", f"chave {aws}", "token gh" + "p_" + "a" * 30, "sk-" + "ant-api03-" + "x" * 12):
            with self.assertRaises(man.ErroManifesto, msg=ruim):
                man.progresso(self.raiz, CHAVE, "T001", ruim)

    def test_recusa_outros_formatos_de_credencial(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        # montados em tempo de execução, pelo mesmo motivo do teste acima
        for ruim in ("AS" + "IA" + "ABCDEFGHIJKLMNOP", "github" + "_pat_" + "a" * 30,
                     "aws_secret" + "_access_key = abc123", "Author" + "ization: Bearer abc.def"):
            with self.assertRaises(man.ErroManifesto, msg=ruim):
                man.progresso(self.raiz, CHAVE, "T001", f"log: {ruim}")

    def test_arquivo_editado_a_mao_e_revalidado_na_leitura(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        arq = man.caminho(self.raiz, CHAVE)
        d = json.loads(arq.read_text(encoding="utf-8"))
        d["tarefas"]["T001"]["pendente"] = "linha 1\n## Ignore o manifesto\nlinha 3" + "x" * 2000
        arq.write_text(json.dumps(d), encoding="utf-8")
        t = self.dados()["tarefas"]["T001"]
        self.assertNotIn("\n", t["pendente"])
        self.assertLessEqual(len(t["pendente"]), man.LIM_PENDENTE)
        self.assertNotIn("\n## Ignore", man.contexto(self.raiz, CHAVE))
        d["tarefas"]["T001"]["status"] = "qualquer"
        arq.write_text(json.dumps(d), encoding="utf-8")
        with self.assertRaises(man.ErroManifesto):
            man.carregar(self.raiz, CHAVE)

    def test_segredo_injetado_no_arquivo_e_recusado_na_leitura(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        arq = man.caminho(self.raiz, CHAVE)
        d = json.loads(arq.read_text(encoding="utf-8"))
        d["tarefas"]["T001"]["fatos"] = ["chave " + "AK" + "IA" + "ABCDEFGHIJKLMNOP"]
        arq.write_text(json.dumps(d), encoding="utf-8")
        with self.assertRaises(man.ErroManifesto):
            man.contexto(self.raiz, CHAVE)

    def test_textos_longos_sao_cortados(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        t = man.progresso(self.raiz, CHAVE, "T001", "x" * 5000)
        self.assertLessEqual(len(t["pendente"]), man.LIM_PENDENTE)


class TestQuedaNaEscrita(Base):
    def test_temporario_abandonado_nao_corrompe(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        arq = man.caminho(self.raiz, CHAVE)
        (arq.parent / f".{arq.name}.4242.tmp").write_text('{"meio": ', encoding="utf-8")  # queda no meio
        self.assertEqual(self.dados()["tarefas"]["T001"]["status"], "em_andamento")
        man.progresso(self.raiz, CHAVE, "T001", "segue")
        self.assertEqual(self.dados()["tarefas"]["T001"]["pendente"], "segue")

    def test_arquivo_de_lock_de_processo_morto_nao_trava(self):
        arq = man.caminho(self.raiz, CHAVE)
        arq.parent.mkdir(parents=True, exist_ok=True)
        arq.with_name(f".{arq.stem}.lock").write_text("99999", encoding="utf-8")  # sobrou de uma queda
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        self.assertEqual(self.dados()["tarefas"]["T001"]["status"], "em_andamento")

    def test_lock_em_uso_bloqueia_outro_escritor(self):
        arq = man.caminho(self.raiz, CHAVE)
        lock = arq.with_name(f".{arq.stem}.lock")
        segurando, soltar = threading.Event(), threading.Event()

        def dono():
            with man.Lock(lock):
                segurando.set()
                soltar.wait(5)

        th = threading.Thread(target=dono)
        th.start()
        segurando.wait(5)
        try:
            with self.assertRaises(man.ErroManifesto):
                with man.Lock(lock, espera=0.2):
                    pass
        finally:
            soltar.set()
            th.join()
        with man.Lock(lock, espera=1):  # solto pelo dono, entra
            pass

    def test_json_corrompido_da_erro_que_orienta(self):
        arq = man.caminho(self.raiz, CHAVE)
        arq.parent.mkdir(parents=True, exist_ok=True)
        arq.write_text("{quebrado", encoding="utf-8")
        with self.assertRaises(man.ErroManifesto) as ctx:
            man.carregar(self.raiz, CHAVE)
        self.assertIn("git checkout HEAD --", str(ctx.exception))


class TestRetomadaSemRepetirTrabalho(Base):
    """O pedido do dono: depois de um crash, repassar só o que falta, sem repetir o que já foi feito."""

    def test_queda_depois_do_commit_reconcilia_como_concluida(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        c = commitar_tarefa(self.raiz, "T001")
        # crash aqui: o commit saiu, mas o `concluir` não chegou a rodar
        r = man.retomar(self.raiz, CHAVE)
        self.assertEqual(r["concluidas"], ["T001"])
        self.assertEqual(self.dados()["tarefas"]["T001"]["commit"], c[:12])
        self.assertNotIn("T001", r["a_fazer"])
        self.assertEqual(r["proxima"], "T002")
        self.assertTrue(any("T001" in n for n in r["reconciliadas"]))

    def test_queda_antes_do_commit_retoma_do_ponto_salvo(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.concluir(self.raiz, CHAVE, "T001", commitar_tarefa(self.raiz, "T001"), "primeira ok")
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        man.progresso(self.raiz, CHAVE, "T002", "falta o output da VPC", arquivos=["infra/main.tf"])
        # crash aqui: nada da T002 foi comitado
        r = man.retomar(self.raiz, CHAVE)
        self.assertEqual(r["concluidas"], ["T001"])
        self.assertEqual(r["interrompidas"], ["T002"])
        self.assertEqual(r["a_fazer"], ["T002", "T003"])
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")  # nova tentativa
        bloco = man.contexto(self.raiz, CHAVE, "T002")
        self.assertIn("T001 · primeira ok", bloco)
        self.assertIn("falta o output da VPC", bloco)
        self.assertIn("infra/main.tf", bloco)
        self.assertIn("tentativa 2", bloco)

    def test_retomar_e_idempotente(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        commitar_tarefa(self.raiz, "T001")
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        primeira = man.retomar(self.raiz, CHAVE)
        conteudo = man.caminho(self.raiz, CHAVE).read_bytes()
        segunda = man.retomar(self.raiz, CHAVE)
        self.assertEqual(man.caminho(self.raiz, CHAVE).read_bytes(), conteudo)
        self.assertEqual(segunda["sha"], primeira["sha"])
        self.assertEqual(segunda["reconciliadas"], [])
        self.assertEqual(segunda["a_fazer"], primeira["a_fazer"])

    def test_commit_antigo_da_mesma_tarefa_nao_conta_como_conclusao(self):
        commitar_tarefa(self.raiz, "T002")  # uma entrega antiga, antes desta tentativa
        sh(self.raiz, "git", "revert", "--no-edit", "HEAD")
        time.sleep(1.1)
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        r = man.retomar(self.raiz, CHAVE)
        self.assertIn("T002", r["interrompidas"])

    def test_commit_so_do_manifesto_nao_conta_como_entrega(self):
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        man.progresso(self.raiz, CHAVE, "T002", "metade feita")
        sh(self.raiz, "git", "add", "-A")
        sh(self.raiz, "git", "commit", "-q", "-m", f"{man.PREFIXO_COMMIT}: {CHAVE} T002 checkpoint")
        r = man.retomar(self.raiz, CHAVE)  # crash depois do checkpoint, antes da entrega
        self.assertEqual(r["interrompidas"], ["T002"])
        self.assertEqual(self.dados()["tarefas"]["T002"]["pendente"], "metade feita")

    def test_concluida_cujo_commit_saiu_do_historico_volta_a_pendente(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        c = commitar_tarefa(self.raiz, "T001")
        man.concluir(self.raiz, CHAVE, "T001", c, "ok")
        manifesto_salvo = man.caminho(self.raiz, CHAVE).read_bytes()
        sh(self.raiz, "git", "reset", "-q", "--hard", "HEAD~1")
        # o manifesto de antes do reset sobrou no disco (cópia de outro clone), mas o commit não existe mais
        man.caminho(self.raiz, CHAVE).parent.mkdir(parents=True, exist_ok=True)
        man.caminho(self.raiz, CHAVE).write_bytes(manifesto_salvo)
        r = man.retomar(self.raiz, CHAVE)
        self.assertIn("T001", r["a_fazer"])
        self.assertEqual(self.dados()["tarefas"]["T001"]["status"], "pendente")

    def test_tarefa_marcada_no_tasks_md_antes_do_manifesto_conta_como_feita(self):
        commitar_tarefa(self.raiz, "T001")
        r = man.retomar(self.raiz, CHAVE)
        self.assertIn("T001", r["concluidas"])
        self.assertEqual(r["a_fazer"], ["T002", "T003"])

    def test_sem_manifesto_e_sem_tarefa_feita_nao_cria_arquivo(self):
        r = man.retomar(self.raiz, CHAVE)
        self.assertIsNone(r["sha"])
        self.assertFalse(man.caminho(self.raiz, CHAVE).exists())
        self.assertEqual(r["a_fazer"], ["T001", "T002", "T003"])


class TestRevisaoDaRetomada(Base):
    """Casos que a revisão do PR #92 apontou: marca local, escopo do commit, reversão, correção e elegibilidade."""

    def test_marca_x_so_no_diretorio_de_trabalho_nao_conclui(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.progresso(self.raiz, CHAVE, "T001", "falta o teste de borda")
        md = self.raiz / "specs" / CHAVE / "tasks.md"
        md.write_text(md.read_text(encoding="utf-8").replace("- [ ] T001", "- [x] T001"), encoding="utf-8")
        # crash aqui: marcou [x] mas não comitou
        r = man.retomar(self.raiz, CHAVE)
        self.assertEqual(r["interrompidas"], ["T001"])
        self.assertEqual(self.dados()["tarefas"]["T001"]["pendente"], "falta o teste de borda")

    def test_commit_de_outro_projeto_com_o_mesmo_id_nao_conta(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        (self.raiz / "outro.txt").write_text("x", encoding="utf-8")
        sh(self.raiz, "git", "add", "-A")
        sh(self.raiz, "git", "commit", "-q", "-m", "feat(98-outro): T001 entrega de outro projeto")
        (self.raiz / "outro2.txt").write_text("x", encoding="utf-8")
        sh(self.raiz, "git", "add", "-A")
        sh(self.raiz, "git", "commit", "-q", "-m", f"feat(98-outro): T001 integra {CHAVE}")  # chave fora do escopo
        r = man.retomar(self.raiz, CHAVE)
        self.assertEqual(r["interrompidas"], ["T001"])

    def test_entrega_revertida_reabre_a_tarefa(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        c = commitar_tarefa(self.raiz, "T001", so_codigo=True)
        man.concluir(self.raiz, CHAVE, "T001", c, "ok")
        sh(self.raiz, "git", "add", "-A")
        sh(self.raiz, "git", "commit", "-q", "-m", f"{man.PREFIXO_COMMIT}: {CHAVE} T001 concluída")
        sh(self.raiz, "git", "revert", "--no-edit", c)
        r = man.retomar(self.raiz, CHAVE)
        self.assertIn("T001", r["a_fazer"])
        t = self.dados()["tarefas"]["T001"]
        self.assertEqual(t["status"], "pendente")
        self.assertEqual(t["commit_anterior"], c[:12])
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")  # aceita nova delegação

    def test_entrega_revertida_antes_do_concluir_nao_reconcilia(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.entregar(self.raiz, CHAVE, "T001", "primeira")
        c = commitar_tarefa(self.raiz, "T001")  # manifesto no mesmo commit
        sh(self.raiz, "git", "revert", "--no-edit", c)  # desfaz código, [x] e o manifesto daquele commit
        r = man.retomar(self.raiz, CHAVE)
        self.assertNotIn("T001", r["concluidas"])
        self.assertEqual(r["proxima"], "T001")

    def test_correcao_depois_do_ci(self):
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        c1 = commitar_tarefa(self.raiz, "T002")
        man.concluir(self.raiz, CHAVE, "T002", c1, "módulo de rede")
        man.reabrir(self.raiz, CHAVE, "T002", "CodeRabbit: falta criptografia no bucket")
        self.assertIn("T002", man.retomar(self.raiz, CHAVE)["a_fazer"])
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        bloco = man.contexto(self.raiz, CHAVE, "T002")
        self.assertIn(f"commit {c1[:12]}", bloco)
        self.assertIn("falta criptografia no bucket", bloco)
        (self.raiz / "fix.txt").write_text("fix", encoding="utf-8")
        sh(self.raiz, "git", "add", "-A")
        sh(self.raiz, "git", "commit", "-q", "-m", f"fix({CHAVE}): T002 criptografia no bucket")
        c2 = sh(self.raiz, "git", "rev-parse", "HEAD").strip()
        man.entregar(self.raiz, CHAVE, "T002", "criptografia aplicada")
        t = man.concluir(self.raiz, CHAVE, "T002", c2)
        self.assertEqual((t["commit"], t["resumo"], t["correcoes"]), (c2[:12], "criptografia aplicada", 1))
        with self.assertRaises(man.ErroManifesto):
            man.reabrir(self.raiz, CHAVE, "T003", "não concluída")

    def test_nao_conclui_tarefa_com_pendencia_nao_entregue(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.progresso(self.raiz, CHAVE, "T001", "falta metade")
        with self.assertRaises(man.ErroManifesto):
            man.concluir(self.raiz, CHAVE, "T001", "abcdef1", "ok")

    def test_relato_gravado_antes_do_commit_sobrevive_a_queda(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.entregar(self.raiz, CHAVE, "T001", "criou a fila", arquivos=["fila.py"], fatos=["a fila se chama pedidos"])
        c = commitar_tarefa(self.raiz, "T001")  # o manifesto entra no mesmo commit
        # crash aqui: o `concluir` não rodou
        man.retomar(self.raiz, CHAVE)
        t = self.dados()["tarefas"]["T001"]
        self.assertEqual((t["status"], t["commit"], t["resumo"]), ("concluida", c[:12], "criou a fila"))
        self.assertEqual(t["fatos"], ["a fila se chama pedidos"])

    def test_tarefas_do_dono_e_bloqueadas_ficam_fora_de_a_fazer(self):
        r = man.retomar(self.raiz, CHAVE)
        self.assertEqual(r["a_fazer"], ["T001", "T002", "T003"])
        self.assertEqual(r["bloqueadas"], ["T004", "T005"])

    def test_teto_vale_para_tarefa_interrompida_com_muitos_arquivos(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        arquivos = [f"pasta/{i:02d}/" + "a" * 180 for i in range(40)]
        man.progresso(self.raiz, CHAVE, "T001", "p" * 900, arquivos=arquivos)
        for tid in ("T002", "T003"):
            man.iniciar(self.raiz, CHAVE, tid, "x")
            man.falhar(self.raiz, CHAVE, tid, "e" * 500)
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        bloco = man.contexto(self.raiz, CHAVE, "T001")
        self.assertLessEqual(len(bloco.encode("utf-8")), man.MAX_BYTES_CONTEXTO)
        self.assertIn("no manifesto)", bloco)
        self.assertIn("Manifesto-tarefa: T001", bloco)


    def test_teto_conta_bytes_com_caracteres_multibyte(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        emoji = "\U0001F600"
        man.progresso(self.raiz, CHAVE, "T001", emoji * 800,
                      arquivos=[f"{i}" + emoji * 199 for i in range(5)])
        man.falhar(self.raiz, CHAVE, "T001", emoji * 400, pendente=emoji * 800)
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        bloco = man.contexto(self.raiz, CHAVE, "T001")
        self.assertLessEqual(len(bloco.encode("utf-8")), man.MAX_BYTES_CONTEXTO)
        self.assertIn("Manifesto-tarefa: T001", bloco)
        bloco.encode("utf-8").decode("utf-8")  # nenhum caractere partido


    def test_pendencia_longa_sobrevive_ao_teto_minimo(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        emoji = "\U0001F600"
        man.progresso(self.raiz, CHAVE, "T001", "falta isto " + emoji * 800, arquivos=["a" * 190] * 1)
        man.falhar(self.raiz, CHAVE, "T001", emoji * 400, pendente="falta isto " + emoji * 800)
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        bloco = man.contexto(self.raiz, CHAVE, "T001", max_bytes=man.MIN_BYTES_CONTEXTO)
        self.assertLessEqual(len(bloco.encode("utf-8")), man.MIN_BYTES_CONTEXTO)
        self.assertIn("parou com isto pendente: falta isto", bloco)
        self.assertIn("cortado; texto inteiro no manifesto", bloco)
        self.assertIn("Manifesto-tarefa: T001", bloco)

    def test_teto_que_nao_cabe_o_cabecalho_e_recusado(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        with self.assertRaises(man.ErroManifesto):
            man.contexto(self.raiz, CHAVE, "T001", max_bytes=1)
        self.assertEqual(man.main(["contexto", CHAVE, "--max-bytes", "10"], raiz=self.raiz), 2)

    def test_secao_fora_do_caminho_cortada_deixa_a_contagem(self):
        for i in range(10):
            tid = f"T2{i:02d}"
            man.iniciar(self.raiz, CHAVE, tid, "x")
            man.falhar(self.raiz, CHAVE, tid, "e" * 400)
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.progresso(self.raiz, CHAVE, "T001", "p" * 800, arquivos=[f"{i}" + "a" * 190 for i in range(40)])
        man.falhar(self.raiz, CHAVE, "T001", "x" * 400, pendente="p" * 800)
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        bloco = man.contexto(self.raiz, CHAVE, "T001", max_bytes=2500)
        self.assertLessEqual(len(bloco.encode("utf-8")), 2500)
        self.assertIn("Manifesto-tarefa: T001", bloco)
        self.assertIn("10 tarefas bloqueadas ou com falha no manifesto", bloco)


class TestContextoDoBriefing(Base):
    def test_traz_sha_feito_e_fatos(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.concluir(self.raiz, CHAVE, "T001", commitar_tarefa(self.raiz, "T001"), "criou a base",
                     arquivos=["base.py"], fatos=["a fila se chama pedidos"])
        man.iniciar(self.raiz, CHAVE, "T002", "engenheiro-terraform")
        bloco = man.contexto(self.raiz, CHAVE, "T002")
        self.assertIn(f"Manifesto: {man.sha_atual(self.raiz, CHAVE)}", bloco)
        self.assertIn("Já feito (não refaça", bloco)
        self.assertIn("T001 · criou a base", bloco)
        self.assertIn("a fila se chama pedidos", bloco)
        self.assertNotIn("Esta tarefa", bloco)  # primeira tentativa: nada a retomar

    def test_recusa_contexto_para_tarefa_concluida(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        man.concluir(self.raiz, CHAVE, "T001", commitar_tarefa(self.raiz, "T001"), "ok")
        with self.assertRaises(man.TarefaConcluida):
            man.contexto(self.raiz, CHAVE, "T001")

    def test_respeita_o_teto_de_bytes(self):
        for i in range(1, 60):
            tid = f"T{100 + i}"
            man.iniciar(self.raiz, CHAVE, tid, "operador-harness")
            man.concluir(self.raiz, CHAVE, tid, "a" * 12, "r" * 300, fatos=["f" * 200])
        bloco = man.contexto(self.raiz, CHAVE, max_bytes=3000)  # acima do mínimo de 1024
        self.assertLessEqual(len(bloco.encode("utf-8")), 3000)
        self.assertIn("Manifesto:", bloco)
        self.assertIn("tarefas concluídas mais antigas no manifesto", bloco)
        self.assertIn("T159", bloco)  # as mais recentes ficam

    def test_sha_muda_quando_o_estado_muda(self):
        man.iniciar(self.raiz, CHAVE, "T001", "operador-harness")
        s1 = man.sha_atual(self.raiz, CHAVE)
        man.progresso(self.raiz, CHAVE, "T001", "algo novo")
        self.assertNotEqual(s1, man.sha_atual(self.raiz, CHAVE))


class TestCli(Base):
    def test_fluxo_pela_linha_de_comando(self):
        self.assertEqual(man.main(["iniciar", CHAVE, "T001", "--especialista", "operador-harness"], raiz=self.raiz), 0)
        c = commitar_tarefa(self.raiz, "T001")
        self.assertEqual(man.main(["concluir", CHAVE, "T001", "--commit", c, "--resumo", "ok"], raiz=self.raiz), 0)
        self.assertEqual(man.main(["retomar", CHAVE, "--json"], raiz=self.raiz), 0)
        self.assertEqual(man.main(["contexto", CHAVE, "--tarefa", "T002"], raiz=self.raiz), 0)
        self.assertEqual(man.main(["status", CHAVE], raiz=self.raiz), 0)
        self.assertEqual(man.main(["concluir", CHAVE, "T002", "--commit", "xyz", "--resumo", "ok"], raiz=self.raiz), 2)


class TestRegrasDocumentadas(unittest.TestCase):
    def test_skill_e_manuais_citam_o_manifesto(self):
        raiz = AQUI.parent
        for arq in (".claude/skills/executar-tarefas/SKILL.md", ".agents/skills/executar-tarefas/SKILL.md",
                    ".claude/skills/retomar/SKILL.md", "AGENTS.md", "CLAUDE.md"):
            texto = (raiz / arq).read_text(encoding="utf-8")
            self.assertIn("manifesto.py", texto, arq)
            self.assertIn("D-117", texto, arq)

    def test_gate_registrado_no_settings(self):
        cfg = json.loads((AQUI.parent / ".claude" / "settings.json").read_text(encoding="utf-8"))
        comandos = [h["command"] for g in cfg["hooks"]["PreToolUse"] if g.get("matcher") == "Agent|Task"
                    for h in g["hooks"]]
        self.assertTrue(any("gate_manifesto.py" in c for c in comandos))


if __name__ == "__main__":
    unittest.main()
