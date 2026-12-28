import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, statSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { criarEstadoLocal, nomeSeguro } from '../src/estado-projeto.js';

const novaHome = () => mkdtempSync(join(tmpdir(), 'sddh-estado-'));
const posix = process.platform !== 'win32';

function hashDir(dir) {
  const h = createHash('sha256');
  const andar = (d) => {
    for (const n of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(d, n.name);
      h.update(relative(dir, p));
      if (n.isDirectory()) andar(p); else h.update(readFileSync(p));
    }
  };
  andar(dir);
  return h.digest('hex');
}

test('ativar A, B, A mantém o mesmo session_id e não toca o .harness/ de A', async () => {
  const home = novaHome();
  const repoA = mkdtempSync(join(tmpdir(), 'sddh-repoA-'));
  mkdirSync(join(repoA, '.harness'));
  writeFileSync(join(repoA, '.harness', 'tarefas.json'), '{"x":1}');
  const antes = hashDir(join(repoA, '.harness'));
  const e = criarEstadoLocal({ homeDir: home });
  await e.ativar('acme/a');
  await e.salvar('acme/a', 'sessao.json', { session_id: 'sid-A' });
  await e.ativar('acme/b');
  await e.salvar('acme/b', 'sessao.json', { session_id: 'sid-B' });
  assert.equal(e.ativoId(), 'acme/b');
  await e.ativar('acme/a');
  assert.equal(e.ativoId(), 'acme/a');
  assert.equal((await e.carregar('acme/a', 'sessao.json')).session_id, 'sid-A');
  assert.equal((await e.carregar('acme/b', 'sessao.json')).session_id, 'sid-B');
  assert.equal(hashDir(join(repoA, '.harness')), antes);
  // novo gerenciador sobre a mesma home recupera o ativo
  assert.equal(criarEstadoLocal({ homeDir: home }).ativoId(), 'acme/a');
});

test('arquivos do estado são criados em projetos/<pasta>/ e chat.jsonl acumula linhas', async () => {
  const home = novaHome();
  const e = criarEstadoLocal({ homeDir: home });
  await e.ativar('acme/a');
  await e.salvar('acme/a', 'agentes-estado.json', { claude: 'ok' });
  await e.salvar('acme/a', 'execucao.json', { pid: 1 });
  await e.anexarChat('acme/a', { papel: 'usuario', texto: 'oi' });
  await e.anexarChat('acme/a', { papel: 'agente', texto: 'olá' });
  const dir = e.pastaDoProjeto('acme/a');
  assert.equal(resolve(dir, '..'), resolve(home, 'projetos'));
  for (const f of ['sessao.json', 'agentes-estado.json', 'execucao.json', 'chat.jsonl']) assert.ok(existsSync(join(dir, f)), f);
  assert.deepEqual(await e.carregar('acme/a', 'agentes-estado.json'), { claude: 'ok' });
  assert.deepEqual((await e.lerChat('acme/a')).map((l) => l.texto), ['oi', 'olá']);
  await assert.rejects(() => e.carregar('acme/a', 'inexistente.json'), /arquivo/);
  assert.equal(await e.carregar('acme/b', 'sessao.json'), undefined);
  await assert.rejects(() => e.salvar('acme/a', '../x.json', {}), /arquivo/);
});

test('permissões 0700 na pasta e 0600 nos arquivos (POSIX)', { skip: !posix && 'chmod sem efeito no Windows' }, async () => {
  const e = criarEstadoLocal({ homeDir: novaHome() });
  await e.ativar('acme/a');
  await e.salvar('acme/a', 'execucao.json', {});
  await e.anexarChat('acme/a', { t: 1 });
  const dir = e.pastaDoProjeto('acme/a');
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const f of ['sessao.json', 'execucao.json', 'chat.jsonl']) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
});

test('ids hostis viram nome de pasta seguro dentro da home', async () => {
  const home = novaHome();
  const e = criarEstadoLocal({ homeDir: home });
  const hostis = ['../../etc', '..', '.', 'a/../../b', 'a\\..\\b', '/abs/solto', 'C:\\Windows', 'CON', 'a\0b', 'x'.repeat(500), 'acme/repo'];
  const nomes = new Set();
  for (const id of hostis) {
    const dir = e.pastaDoProjeto(id);
    const rel = relative(resolve(home, 'projetos'), dir);
    assert.ok(rel && !rel.startsWith('..') && !rel.includes(sep) && !rel.includes('/'), `${id} -> ${rel}`);
    assert.match(rel, /^p-[A-Za-z0-9_%-]+$/);
    assert.ok(rel.length <= 120);
    nomes.add(rel);
    await e.salvar(id, 'sessao.json', { id });
  }
  assert.equal(nomes.size, hostis.length, 'sem colisões');
  assert.equal(nomeSeguro('acme/repo'), nomeSeguro('acme/repo'));
  assert.notEqual(nomeSeguro('a/b'), nomeSeguro('a_b'));
  for (const bad of ['', '   ', null, undefined, 3]) assert.throws(() => e.pastaDoProjeto(bad), /id/);
  assert.deepEqual(readdirSync(home).sort(), ['projetos']);
});
