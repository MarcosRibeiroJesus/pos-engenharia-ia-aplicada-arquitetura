import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarStore } from '../src/harness-store/index.js';
import { criarMemoria } from '../src/memoria.js';

const DATA = '2026-12-12T10:00:00Z';
let dir;
let memoria;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'memoria-'));
  const store = criarStore({ dirHarness: dir, dono: 'teste', auditar: async () => {} });
  memoria = criarMemoria({ store });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const lerArq = (rel) => readFileSync(join(dir, ...rel.split('/')), 'utf8');
const fato = (extra = {}) => ({
  slug: 'usar-sqlite', titulo: 'Usar SQLite', tipo: 'decisao', fonte: 'usuario na sessão',
  data: DATA, autor: 'usuario', certeza: 'confirmado', resumo: 'Banco local em SQLite', corpo: 'Texto.', ...extra,
});
const linhasDoIndice = (slug) => lerArq('memory/INDEX.md').split('\n').filter((l) => l.includes(`](${slug}.md)`));

describe('memória (RF-107)', () => {
  test('fato e linha do índice gravados juntos', async () => {
    await memoria.registrarFato(fato());
    assert.match(lerArq('memory/usar-sqlite.md'), /^titulo: Usar SQLite$/m);
    const l = linhasDoIndice('usar-sqlite');
    assert.equal(l.length, 1);
    assert.match(l[0], /^- \[Usar SQLite\]\(usar-sqlite\.md\) · decisao · 2026-12-12T10:00:00Z · Banco local em SQLite$/);
  });

  test('uma linha por fato no índice, mesmo com vários fatos', async () => {
    await memoria.registrarFato(fato());
    await memoria.registrarFato(fato({ slug: 'outro-fato', titulo: 'Outro' }));
    assert.equal(linhasDoIndice('usar-sqlite').length, 1);
    assert.equal(linhasDoIndice('outro-fato').length, 1);
  });

  test('gravações concorrentes não perdem linha do índice', async () => {
    await Promise.all(['aaa', 'bbb', 'ccc', 'ddd'].map((s) => memoria.registrarFato(fato({ slug: s, titulo: s }))));
    for (const s of ['aaa', 'bbb', 'ccc', 'ddd']) assert.equal(linhasDoIndice(s).length, 1);
  });

  test('substitui arquiva o antigo e move a linha para a seção de arquivados', async () => {
    await memoria.registrarFato(fato());
    await memoria.registrarFato(fato({ slug: 'usar-postgres', titulo: 'Usar Postgres', substitui: 'usar-sqlite' }));
    assert.match(lerArq('memory/usar-sqlite.md'), /^status: arquivado$/m);
    assert.match(lerArq('memory/usar-postgres.md'), /^substitui: usar-sqlite$/m);
    const idx = lerArq('memory/INDEX.md');
    assert.ok(idx.indexOf('](usar-postgres.md)') < idx.indexOf('## Arquivados'));
    assert.ok(idx.indexOf('](usar-sqlite.md)') > idx.indexOf('## Arquivados'));
    assert.equal(linhasDoIndice('usar-sqlite').length, 1);
  });

  test('substitui de fato inexistente é recusado sem gravar nada', async () => {
    await assert.rejects(() => memoria.registrarFato(fato({ substitui: 'nao-existe' })), { codigo: 'substitui_inexistente' });
    assert.equal(existsSync(join(dir, 'memory', 'usar-sqlite.md')), false);
    assert.equal(existsSync(join(dir, 'memory', 'INDEX.md')), false);
  });

  test('fato sem fonte ou sem data é recusado e nada é gravado', async () => {
    for (const campo of ['fonte', 'data']) {
      await assert.rejects(() => memoria.registrarFato(fato({ [campo]: '' })), { codigo: 'proveniencia' });
      await assert.rejects(() => memoria.registrarFato(fato({ [campo]: undefined })), { codigo: 'proveniencia' });
    }
    assert.equal(existsSync(join(dir, 'memory', 'usar-sqlite.md')), false);
  });

  test('fato do modelo vira inferido, mesmo pedindo confirmado', async () => {
    await memoria.registrarFato(fato({ autor: 'claude-code/opus', certeza: 'confirmado' }));
    assert.match(lerArq('memory/usar-sqlite.md'), /^certeza: inferido$/m);
  });

  test('fato do usuário mantém confirmado', async () => {
    await memoria.registrarFato(fato());
    assert.match(lerArq('memory/usar-sqlite.md'), /^certeza: confirmado$/m);
  });

  test('slug repetido, slug inválido e título com quebra de linha são recusados', async () => {
    await memoria.registrarFato(fato());
    await assert.rejects(() => memoria.registrarFato(fato()), { codigo: 'slug_existente' });
    await assert.rejects(() => memoria.registrarFato(fato({ slug: 'A_B' })), { codigo: 'validacao' });
    await assert.rejects(() => memoria.registrarFato(fato({ slug: 'novo-fato', titulo: 'a\nstatus: arquivado' })), { codigo: 'validacao' });
  });

  test('segredo no corpo é recusado e nada é gravado', async () => {
    await assert.rejects(() => memoria.registrarFato(fato({ corpo: 'token ghp_' + 'a'.repeat(36) })));
    assert.equal(existsSync(join(dir, 'memory', 'usar-sqlite.md')), false);
    assert.equal(existsSync(join(dir, 'memory', 'INDEX.md')), false);
  });

  test('arquivarFato arquiva e atualiza o índice na mesma operação', async () => {
    await memoria.registrarFato(fato());
    await memoria.arquivarFato('usar-sqlite');
    assert.match(lerArq('memory/usar-sqlite.md'), /^status: arquivado$/m);
    const idx = lerArq('memory/INDEX.md');
    assert.ok(idx.indexOf('](usar-sqlite.md)') > idx.indexOf('## Arquivados'));
    await assert.rejects(() => memoria.arquivarFato('nao-existe'), { codigo: 'fato_inexistente' });
  });
});
