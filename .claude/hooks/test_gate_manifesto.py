"""Gate do manifesto (D-117): todo especialista na fase implementar recebe o manifesto atual."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

HOOKS = Path(__file__).resolve().parent
REPO = HOOKS.parents[1]
sys.path.insert(0, str(HOOKS))
import gate_manifesto as gate  # noqa: E402

CHAVE = "99-demo"


def montar(tmp: Path, fase: str = "implementar") -> Path:
    raiz = tmp / "r"
    (raiz / "harness").mkdir(parents=True)
    for py in (REPO / "harness").glob("*.py"):
        shutil.copy(py, raiz / "harness" / py.name)
    (raiz / "harness" / "especialistas.json").write_text(
        json.dumps({"especialistas": {"engenheiro-terraform": {}, "operador-harness": {}}}), encoding="utf-8")
    fases = json.loads((REPO / "harness" / "estado.json").read_text(encoding="utf-8"))["fases"]
    (raiz / "harness" / "estado.json").write_text(json.dumps({"versao": 1, "fases": fases, "projetos": [
        {"chave": CHAVE, "specs": f"specs/{CHAVE}/", "fase": fase}]}), encoding="utf-8")
    subprocess.run(["git", "init", "-q", str(raiz)], check=True)
    return raiz


def entrada(prompt: str, tipo: str = "engenheiro-terraform") -> dict:
    return {"tool_input": {"subagent_type": tipo, "prompt": prompt}}


def manifesto(raiz: Path):
    sys.path.insert(0, str(raiz / "harness"))
    import manifesto as man
    return man


def test_sem_manifesto_na_fase_implementar_nega_e_ensina(tmp_path):
    raiz = montar(tmp_path)
    motivo = gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002\nfaça X"), raiz)
    assert motivo and "manifesto.py iniciar 99-demo T002" in motivo


def test_briefing_sem_linha_manifesto_e_negado(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T002", "engenheiro-terraform")
    motivo = gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002\nfaça X"), raiz)
    assert motivo and "Manifesto:" in motivo and "contexto 99-demo --tarefa T002" in motivo


def test_briefing_com_o_bloco_atual_passa(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T002", "engenheiro-terraform")
    bloco = man.contexto(raiz, CHAVE, "T002")
    assert gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002\n\n{bloco}\nfaça X"), raiz) is None


def test_sha_velho_e_negado(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T002", "engenheiro-terraform")
    bloco = man.contexto(raiz, CHAVE, "T002")
    man.progresso(raiz, CHAVE, "T002", "estado mudou depois do bloco")
    motivo = gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002\n\n{bloco}"), raiz)
    assert motivo and "desatualizado" in motivo


def test_tarefa_ja_concluida_nao_e_redelegada(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T001", "operador-harness")
    man.concluir(raiz, CHAVE, "T001", "abcdef1", "feita")
    bloco = man.contexto(raiz, CHAVE)
    motivo = gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T001\n\n{bloco}"), raiz)
    assert motivo and "já está concluída" in motivo


def test_tarefa_do_bloco_nao_e_confundida_com_a_do_briefing(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T001", "operador-harness")
    man.concluir(raiz, CHAVE, "T001", "abcdef1", "feita")
    man.iniciar(raiz, CHAVE, "T002", "engenheiro-terraform")
    bloco = man.contexto(raiz, CHAVE, "T002")
    # sem a linha `Tarefa:`, o gate procura o id fora do bloco colado (que lista a T001 como feita)
    assert gate.decidir(entrada(f"Projeto: {CHAVE}\n\n{bloco}\nImplemente a T002 conforme o tasks.md"), raiz) is None


def test_bloco_de_outra_tarefa_e_negado(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T002", "engenheiro-terraform")
    man.iniciar(raiz, CHAVE, "T003", "engenheiro-terraform")
    bloco_t3 = man.contexto(raiz, CHAVE, "T003")
    motivo = gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002\n\n{bloco_t3}"), raiz)
    assert motivo and "da T003" in motivo and "--tarefa T002" in motivo


def test_tarefa_reaberta_para_correcao_pode_ser_delegada(tmp_path):
    raiz = montar(tmp_path)
    man = manifesto(raiz)
    man.iniciar(raiz, CHAVE, "T001", "operador-harness")
    man.concluir(raiz, CHAVE, "T001", "abcdef1", "feita")
    man.reabrir(raiz, CHAVE, "T001", "achado do CI")
    man.iniciar(raiz, CHAVE, "T001", "operador-harness")
    bloco = man.contexto(raiz, CHAVE, "T001")
    assert gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T001\n\n{bloco}"), raiz) is None


def test_fora_da_fase_implementar_ou_fora_de_especialista_passa(tmp_path):
    raiz = montar(tmp_path, fase="planejar")
    assert gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002"), raiz) is None
    raiz2 = montar(tmp_path / "b")
    assert gate.decidir(entrada(f"Projeto: {CHAVE}\nTarefa: T002", tipo="Explore"), raiz2) is None
    assert gate.decidir(entrada("sem projeto"), raiz2) is None


def test_falha_aberto_sem_estado(tmp_path):
    assert gate.decidir(entrada(f"Projeto: {CHAVE}"), tmp_path) is None


def test_main_responde_deny_em_json(tmp_path, monkeypatch, capsys):
    raiz = montar(tmp_path)
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(raiz))
    import io
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps(entrada(f"Projeto: {CHAVE}\nTarefa: T002"))))
    assert gate.main() == 0
    saida = json.loads(capsys.readouterr().out)
    assert saida["hookSpecificOutput"]["permissionDecision"] == "deny"
