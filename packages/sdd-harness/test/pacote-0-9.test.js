import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verificarNeutralidade } from '../scripts/neutralidade.js';

const PACOTE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAIZ = resolve(PACOTE, '..', '..');
const lerJson = (c) => JSON.parse(readFileSync(c, 'utf8'));

test('T087: dist/ traz modelos/ e prompts/ (inclusive os modelos do harness)', () => {
  // O dist/ vem do build do npm test; só gera aqui se faltar (evita corrida com os outros arquivos de teste).
  if (!existsSync(join(PACOTE, 'dist'))) execFileSync(process.execPath, [join(PACOTE, 'scripts', 'build-dist.js')], { stdio: 'pipe' });
  for (const pasta of [join('python-harness', 'modelos'), join('harness-ui', 'src', 'prompts')]) {
    const dir = join(PACOTE, 'dist', pasta);
    assert.ok(existsSync(dir), `falta dist/${pasta}`);
    assert.ok(readdirSync(dir).length > 0, `dist/${pasta} vazio`);
  }
  assert.ok(existsSync(join(PACOTE, 'dist', 'python-harness', 'modelos', 'tags.tftest.hcl')));
  assert.ok(existsSync(join(PACOTE, 'dist', 'harness-ui', 'src', 'prompts', 'spec.md')));
});

test('T087: a neutralidade reprova termo da pós, D-0xx e "assinatura" plantados', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sdd-neutro-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'modelos'));
  writeFileSync(join(dir, 'modelos', 'ok.md'), 'texto genérico\n');
  assert.doesNotThrow(() => verificarNeutralidade(dir));
  for (const ruim of ['CURSO-PRIVADO', 'pos-engenharia-ia-aplicada-arquitetura', 'decisão D-094', 'minha Assinatura Pro']) {
    writeFileSync(join(dir, 'modelos', 'ruim.md'), `x ${ruim} y\n`);
    assert.throws(() => verificarNeutralidade(dir), /proibido/i, ruim);
  }
});

test('T087: dist/ real passa na neutralidade (modelos e prompts inclusos)', () => {
  assert.doesNotThrow(() => verificarNeutralidade(join(PACOTE, 'dist')));
});

test('T087: npm pack --dry-run lista o esperado e nada de test/, fixtures ou .harness/', () => {
  const saida = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: PACOTE, encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'ignore'] });
  const arquivos = JSON.parse(saida)[0].files.map((f) => f.path.replaceAll('\\', '/'));
  for (const esperado of ['package.json', 'README.md', 'LICENSE', 'bin/sdd-harness.js', 'src/orquestrador.js',
    'dist/python-harness/modelos/tags.tftest.hcl', 'dist/harness-ui/src/prompts/spec.md']) {
    assert.ok(arquivos.includes(esperado), `falta no tarball: ${esperado}`);
  }
  for (const f of arquivos) {
    assert.match(f, /^(package\.json|README\.md|LICENSE|bin\/|src\/|dist\/)/, `fora da lista de publicação: ${f}`);
    assert.doesNotMatch(f, /(^|\/)(test|tests|fixtures|\.harness|node_modules|\.env)(\/|$)|\.test\.js$|\.tgz$/, `não deveria ir: ${f}`);
    assert.doesNotMatch(f, /Users|mrj84/i);
  }
});

test('T087: versões em 0.9.0 (pacote e app) e files do package.json', () => {
  const pkg = lerJson(join(PACOTE, 'package.json'));
  assert.equal(pkg.version, '0.9.0');
  assert.equal(lerJson(join(RAIZ, 'apps', 'harness-ui', 'package.json')).version, '0.9.0');
  assert.deepEqual([...pkg.files].sort(), ['LICENSE', 'README.md', 'bin', 'dist', 'src']);
});

test('T087: README com no máximo 5 passos numerados', () => {
  const md = readFileSync(join(PACOTE, 'README.md'), 'utf8');
  const secao = md.split(/^## Instalação e uso[^\n]*\n/m)[1].split(/^## /m)[0];
  const passos = secao.match(/^\d+\.\s/gm) || [];
  assert.ok(passos.length >= 1 && passos.length <= 5, `passos: ${passos.length}`);
});
