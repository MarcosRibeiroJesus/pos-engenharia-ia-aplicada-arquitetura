"""Confere a spec do projeto 00-sdd-harness-multiagente (T001): ajustes do plano e decisões D-085 a D-093."""
from __future__ import annotations

import hashlib
import json
import re
import unittest

from comum import AQUI

RAIZ = AQUI.parent
PROJ = RAIZ / "specs" / "00-sdd-harness-multiagente"
CHAVE = "00-sdd-harness-multiagente"


def ler(p):
    return p.read_text(encoding="utf-8")


class SpecHarnessMultiagente(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = ler(PROJ / "spec.md")
        cls.tasks = ler(PROJ / "tasks.md")
        cls.estado = json.loads(ler(AQUI / "estado.json"))
        cls.projeto = next(p for p in cls.estado["projetos"] if p["chave"] == CHAVE)

    def secao(self, titulo_inicio):
        i = self.spec.index(titulo_inicio)
        m = re.search(r"\n(?:#{2,3} )", self.spec[i + len(titulo_inicio):])
        return self.spec[i:i + len(titulo_inicio) + (m.start() if m else len(self.spec))]

    def test_ajustes_do_plano(self):
        for termo in ("testes_permitidos", "edicao_fora_da_api", "/ws/eventos"):
            self.assertIn(termo, self.spec, termo)
        self.assertIn("harness/<tarefa>", self.secao("### `handoff.md`"))

    def test_decisoes_e_requisitos(self):
        for termo in ("RF-129", "RF-130", "D-092", "perfil_amplo", "integracao"):
            self.assertIn(termo, self.spec, termo)
        self.assertNotIn("push e pull continuam do usuário", self.spec)

    def test_rf129_e_rf130(self):
        i = self.spec.index("- **RF-129")
        rf129 = self.spec[i:self.spec.index("- **RF-130")]
        for termo in ("GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_COUNT",
                      "GH_CONFIG_DIR", "pushInsteadOf", "ADR-0007"):
            self.assertIn(termo, rf129, termo)
        self.assertTrue(list((PROJ / "adr").glob("0007-*.md")))
        j = self.spec.index("- **RF-130")
        rf130 = self.spec[j:self.spec.index("\n### ", j)]
        self.assertIn("POST /api/tarefas/:id/integrar", rf130)

    def test_pendente_so_na_ma_p6(self):
        for l in self.spec.splitlines():
            if "[PENDENTE" in l:
                self.assertIn("MA-P6", l)

    def test_marcadores_do_tasks(self):
        validos = {"DONO", "P"} | set(json.loads(ler(AQUI / "especialistas.json")).get("especialistas", {}) or [])
        esp = json.loads(ler(AQUI / "especialistas.json"))
        validos |= self._chaves(esp)
        achados = re.findall(r"^- \[[ x]\] T\d+ ((?:\[[^\]]+\] ?)+)", self.tasks, re.M)
        self.assertTrue(achados)
        for grupo in achados:
            for m in re.findall(r"\[([^\]]+)\]", grupo):
                self.assertIn(m, validos, m)

    @staticmethod
    def _chaves(esp):
        if isinstance(esp, dict):
            lista = esp.get("especialistas", esp)
        else:
            lista = esp
        if isinstance(lista, dict):
            return set(lista)
        return {e.get("id") or e.get("nome") for e in lista if isinstance(e, dict)}

    def test_plano_intacto(self):
        h = hashlib.sha256((PROJ / "plan.md").read_bytes()).hexdigest()
        self.assertEqual(h, self.projeto["plano_aprovado"]["sha256"])

    def test_pastas(self):
        self.assertIn("packages/sdd-harness/", self.projeto["pastas"])
        self.assertIn("apps/harness-ui/", self.projeto["pastas"])


if __name__ == "__main__":
    unittest.main()
