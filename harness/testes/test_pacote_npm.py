"""Pacote npm genérico do harness (@marcosribeirojesus/sdd-harness, D-080)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from comum import *  # noqa: F401,F403

RAIZ = AQUI.parent
PACOTE_DIR = RAIZ / "packages" / "sdd-harness"
MODELO_PUBLISH = AQUI / "modelos" / "publish-npm.yml"

TERMOS_ESPECIFICOS_PROIBIDOS = (
    "pos-engenharia-ia-aplicada-arquitetura",
    "CURSO-PRIVADO",
    "03-mcp-regras-cdb",
    "02-assistente-agendamento",
    "01-doom",
    "01-recomendacao",
)

# Mesmos padrões do build-dist.js (PADROES_PROIBIDOS_PUBLICO): assinatura de conta,
# identificador interno de decisão e plano pessoal nunca vão para o npm.
PADROES_PUBLICO_PROIBIDOS = (
    re.compile(r"assinatura", re.IGNORECASE),
    re.compile(r"D-\d{3}"),
    re.compile(r"Pro do dono", re.IGNORECASE),
    re.compile(r"plano Pro\b", re.IGNORECASE),
)
PADROES_EXTENSOES_TEXTO = {".js", ".mjs", ".cjs", ".json", ".html", ".css", ".py", ".sh", ".md", ".yml", ".yaml", ".svg"}


class TestPacoteNpmGenerico(unittest.TestCase):
    """D-080: pacote único público @marcosribeirojesus/sdd-harness sem referências específicas da pós."""

    def test_package_json_publico_com_binario_e_escopo(self):
        pkg_path = PACOTE_DIR / "package.json"
        self.assertTrue(pkg_path.is_file(), "falta packages/sdd-harness/package.json")
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
        self.assertEqual(pkg.get("name"), "@marcosribeirojesus/sdd-harness")
        self.assertEqual(pkg.get("version"), "0.9.0")
        self.assertFalse(pkg.get("private", False))
        self.assertEqual((pkg.get("publishConfig") or {}).get("access"), "public")
        self.assertEqual((pkg.get("bin") or {}).get("sdd-harness"), "bin/sdd-harness.js")

    def test_arquivos_do_pacote_nao_trazem_referencias_especificas_da_pos(self):
        self.assertTrue((PACOTE_DIR / "bin" / "sdd-harness.js").is_file(), "falta bin/sdd-harness.js")
        pastas = [PACOTE_DIR / "bin", PACOTE_DIR / "src", PACOTE_DIR / "templates", PACOTE_DIR / "README.md"]
        for item in pastas:
            arqs = [item] if item.is_file() else sorted(p for p in item.rglob("*") if p.is_file())
            for arq in arqs:
                texto = arq.read_text(encoding="utf-8", errors="ignore")
                for termo in TERMOS_ESPECIFICOS_PROIBIDOS:
                    self.assertNotIn(termo, texto, f"termo específico da pós '{termo}' vazou em {arq.relative_to(RAIZ)}")

    def test_dist_publicado_sem_assinatura_nem_identificadores_internos(self):
        # O dist é o que vai para o npm: é ele que precisa estar limpo (D-080, RNF-002).
        dist = PACOTE_DIR / "dist"
        self.assertTrue(dist.is_dir(), "falta packages/sdd-harness/dist: rode node scripts/build-dist.js")
        arqs = sorted(p for p in dist.rglob("*") if p.is_file() and p.suffix in PADROES_EXTENSOES_TEXTO)
        self.assertTrue(arqs, "dist sem arquivos de texto para conferir")
        for arq in arqs:
            texto = arq.read_text(encoding="utf-8", errors="ignore")
            for padrao in PADROES_PUBLICO_PROIBIDOS:
                self.assertIsNone(
                    padrao.search(texto),
                    f"padrão proibido no pacote público ({padrao.pattern}) em {arq.relative_to(RAIZ)}",
                )
            for termo in TERMOS_ESPECIFICOS_PROIBIDOS:
                self.assertNotIn(termo, texto, f"termo específico da pós '{termo}' em {arq.relative_to(RAIZ)}")

    def test_agentes_publicos_sem_nota_da_conta_do_dono(self):
        agentes = PACOTE_DIR / "dist" / "python-harness" / "agentes.json"
        self.assertTrue(agentes.is_file(), "falta dist/python-harness/agentes.json")
        dados = json.loads(agentes.read_text(encoding="utf-8"))

        def chaves(valor):
            if isinstance(valor, dict):
                for k, v in valor.items():
                    yield k
                    yield from chaves(v)
            elif isinstance(valor, list):
                for v in valor:
                    yield from chaves(v)

        self.assertNotIn("nota", set(chaves(dados)))

    def test_modelo_de_publicacao_oidc_com_provenance(self):
        self.assertTrue(MODELO_PUBLISH.is_file(), "falta harness/modelos/publish-npm.yml")
        texto = MODELO_PUBLISH.read_text(encoding="utf-8")
        self.assertIn("--provenance", texto)
        self.assertIn("--access public", texto)
        self.assertIn("id-token: write", texto)
