"""Hooks do Claude Code leem e escrevem UTF-8 mesmo com a página de código do Windows.

O Claude Code manda o evento em UTF-8. Sem reconfigurar os fluxos, o Python no Windows decodifica
com cp1252: "Aprovação do dono" vira mojibake e o gate de delegação nega um disparo aprovado, e as
mensagens dos gates chegam com "�".
"""
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
HOOKS = RAIZ / ".claude" / "hooks"


def rodar(hook: str, evento: dict) -> str:
    env = dict(os.environ, PYTHONIOENCODING="cp1252", PYTHONUTF8="0", CLAUDE_PROJECT_DIR=str(RAIZ))
    saida = subprocess.run([sys.executable, str(HOOKS / hook)], input=json.dumps(evento, ensure_ascii=False).encode("utf-8"),
                           capture_output=True, env=env, timeout=60)
    return saida.stdout.decode("utf-8")


class TestHooksUtf8(unittest.TestCase):
    def test_delegacao_reconhece_aprovacao_com_acento(self):
        evento = {"tool_name": "Agent", "tool_input": {
            "prompt": "Projeto: projeto-que-nao-existe\nAprovação do dono: \"sim\" (dono, 2026-12-11)\n\nTarefa."}}
        self.assertEqual(rodar("gate_delegacao.py", evento).strip(), "")

    def test_pergunta_reconhece_boa_pratica_com_acento(self):
        evento = {"tool_name": "AskUserQuestion", "tool_input": {"questions": [{
            "question": "Qual? Boa prática: coordenador. Erro comum que ela evita: X.", "header": "H",
            "multiSelect": False, "options": [{"label": "A", "description": "Em troca, custa mais."},
                                               {"label": "B", "description": "Em troca, é mais lento."}]}]}}
        self.assertNotIn("Boa prática", rodar("gate_pergunta.py", evento).replace("explique", ""))

    def test_todos_os_hooks_reconfiguram_os_fluxos(self):
        for hook in sorted(HOOKS.glob("*.py")):
            if hook.name.startswith("test_"):
                continue
            with self.subTest(hook=hook.name):
                self.assertIn('"reconfigure", lambda **_: None)(encoding="utf-8")', hook.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
