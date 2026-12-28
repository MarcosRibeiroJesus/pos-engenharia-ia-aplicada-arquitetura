import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inicializarHarness, ARQUIVOS_CONTRATO, DIR_MODELOS } from '../src/inicializar-harness.js';
import { validarArquivo } from '../src/harness-store/contrato.js';

const repo = () => mkdtempSync(join(tmpdir(), 'init-'));
const limpar = (d) => rmSync(d, { recursive: true, force: true });

test('com confirmar:true cria todos os arquivos do contrato e o .gitignore com .lock e tmp/', async () => {
  const d = repo();
  try {
    const r = await inicializarHarness({ raiz: d, confirmar: true });
    assert.deepEqual(r.criados.sort(), Object.keys(ARQUIVOS_CONTRATO).sort());
    for (const rel of Object.keys(ARQUIVOS_CONTRATO)) {
      const abs = join(d, '.harness', ...rel.split('/'));
      assert.ok(existsSync(abs), rel);
      assert.deepEqual(validarArquivo(rel, readFileSync(abs, 'utf8')), [], rel);
    }
    const linhas = readFileSync(join(d, '.harness', '.gitignore'), 'utf8').split(/\r?\n/);
    assert.ok(linhas.includes('.lock'));
    assert.ok(linhas.includes('tmp/'));
    assert.match(readFileSync(join(d, 'CLAUDE.md'), 'utf8'), /sdd-harness:inicio/);
    assert.match(readFileSync(join(d, 'AGENTS.md'), 'utf8'), /\.harness\/handoff\.md/);
  } finally { limpar(d); }
});

test('sem confirmar:true nada é criado', async () => {
  const d = repo();
  try {
    for (const confirmar of [undefined, false, 'true', 1]) {
      await assert.rejects(inicializarHarness({ raiz: d, confirmar }), { codigo: 'confirmacao_necessaria' });
    }
    assert.deepEqual(readdirSync(d), []);
  } finally { limpar(d); }
});

test('reexecutar não sobrescreve nem duplica o bloco', async () => {
  const d = repo();
  try {
    await inicializarHarness({ raiz: d, confirmar: true });
    const antes = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
    const r = await inicializarHarness({ raiz: d, confirmar: true });
    assert.deepEqual(r.criados, []);
    assert.equal(r.existentes.length, Object.keys(ARQUIVOS_CONTRATO).length);
    assert.equal(readFileSync(join(d, 'CLAUDE.md'), 'utf8'), antes);
  } finally { limpar(d); }
});

test('remoto público gera aviso; privado ou ausente, não', async () => {
  const d1 = repo(); const d2 = repo(); const d3 = repo();
  try {
    const a = await inicializarHarness({ raiz: d1, confirmar: true,
      remoto: async () => ({ url: 'https://exemplo.test/org/repo.git', visibilidade: 'public' }) });
    assert.match(a.avisoRemotoPublico, /público/);
    const b = await inicializarHarness({ raiz: d2, confirmar: true, remoto: async () => ({ visibilidade: 'private' }) });
    assert.equal(b.avisoRemotoPublico, undefined);
    const c = await inicializarHarness({ raiz: d3, confirmar: true, remoto: async () => null });
    assert.equal(c.avisoRemotoPublico, undefined);
  } finally { limpar(d1); limpar(d2); limpar(d3); }
});

test('modelos neutros: sem termos da pós', () => {
  const proibidos = /pós|pos-gradua|\bD-0\d\d|disciplina|Marcos|assinatura|curso|módulo \d/i;
  const ler = (dir) => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? ler(p) : [p];
  });
  const arquivos = ler(DIR_MODELOS);
  assert.ok(arquivos.length >= Object.keys(ARQUIVOS_CONTRATO).length);
  for (const f of arquivos) assert.doesNotMatch(readFileSync(f, 'utf8'), proibidos, f);
});
