// T062: especificidades do Antigravity (`agy -p`): timeout por tarefa, transporte PTY, vetor sem_flag. Contrato comum em adaptadores.contrato.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarAdaptadorAntigravity, montarArgvAntigravity, classificarAntigravity } from '../src/adaptadores/antigravity.js';
import { ambienteDoFilho } from '../src/adaptadores/ambiente-filho.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(readFileSync(join(AQUI, 'fixtures', 'cli', 'agy', `${n}.json`), 'utf8'));
const RAIZ_SPEC = join(AQUI, '..', '..', '..', 'specs', '00-sdd-harness-multiagente');

function ambiente() {
  const raiz = mkdtempSync(join(tmpdir(), 't062-'));
  const repo = join(raiz, 'repo');
  execFileSync('git', ['init', '-q', repo], { shell: false });
  writeFileSync(join(repo, 'a.txt'), 'a');
  return { repo, harnessHome: join(raiz, 'home') };
}
const envPai = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GH_TOKEN: 'x', GITHUB_TOKEN: 'x', GCM_X: '1', SSH_AUTH_SOCK: '/s', GEMINI_API_KEY: 'p', GOOGLE_API_KEY: 'p', ANTHROPIC_API_KEY: 'p' };
const resolver = () => ({ ok: true, comando: 'agy-falso', args: [], shell: false });

function filhoFalso() {
  const f = new EventEmitter();
  f.kill = () => { f.morto = true; return true; };
  f.stdout = new EventEmitter();
  f.stderr = new EventEmitter();
  return f;
}

test('argv: --print com prompt, json, plan, sandbox e --print-timeout em segundos', () => {
  const a = montarArgvAntigravity({ prompt: 'P', timeoutMs: 90000 });
  assert.deepEqual(a, ['--print', 'P', '--output-format', 'json', '--mode', 'plan', '--sandbox', '--print-timeout', '90s']);
});

test('retomar usa --conversation com o id; amplo troca por accept-edits e nunca por dangerously-skip', () => {
  const a = montarArgvAntigravity({ prompt: 'P', sessaoId: 'c1', perfil: 'amplo' });
  assert.equal(a[a.indexOf('--conversation') + 1], 'c1');
  assert.ok(a.includes('accept-edits'));
  assert.ok(!a.includes('--dangerously-skip-permissions'));
});

test('ok traz conversation_id como sessão; status ERROR com código 0 não é ok', () => {
  const f = fx('ok');
  const r = classificarAntigravity({ codigo: f.codigo, stdout: f.stdout, stderr: f.stderr });
  assert.equal(r.categoria, 'ok');
  assert.equal(r.sessaoId, 'c0ffee00-0000-4000-8000-000000000001');
  const e = classificarAntigravity({ codigo: 0, stdout: '{"status":"ERROR","error":"Quota exceeded"}', stderr: '' });
  assert.equal(e.categoria, 'cota_esgotada');
});

test('timeout por tarefa: o processo é morto ao expirar e o handle marca expirou', async () => {
  const filho = filhoFalso();
  const timers = [];
  const ad = criarAdaptadorAntigravity({
    spawn: () => filho,
    resolver,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return { unref() {} }; },
    clearTimeout: () => {},
  });
  const { repo, harnessHome } = ambiente();
  const h = await ad.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', timeoutMs: 60000 });
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms >= 60000 && timers[0].ms <= 90000, 'prazo do processo = timeout + folga');
  assert.equal(h.expirou(), false);
  timers[0].fn();
  assert.equal(filho.morto, true);
  assert.equal(h.expirou(), true);
  assert.equal(ad.classificar({ codigo: null, stdout: '', stderr: '', timeout: h.expirou() }).categoria, 'desconhecido');
});

test('o timer é cancelado quando o filho termina antes', async () => {
  const filho = filhoFalso();
  let limpou = 0;
  const ad = criarAdaptadorAntigravity({ spawn: () => filho, resolver, setTimeout: () => ({ unref() {} }), clearTimeout: () => { limpou += 1; } });
  const { repo, harnessHome } = ambiente();
  await ad.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x' });
  filho.emit('close', 0);
  assert.equal(limpou, 1);
});

test('transporte PTY: o pty recebe exatamente o ambiente do filho e o spawn comum não é usado', async () => {
  const chamadasPty = [];
  let spawnComum = 0;
  const pty = {
    spawn: (cmd, args, opcoes) => {
      chamadasPty.push({ cmd, args, opcoes });
      const p = new EventEmitter();
      p.onData = (cb) => p.on('data', cb);
      p.onExit = (cb) => p.on('exit', cb);
      p.kill = () => { p.morto = true; };
      p.pid = 7;
      return p;
    },
  };
  const ad = criarAdaptadorAntigravity({ spawn: () => { spawnComum += 1; return filhoFalso(); }, resolver, pty });
  const { repo, harnessHome } = ambiente();
  const h = await ad.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', transporte: 'pty' });
  assert.equal(spawnComum, 0);
  assert.equal(chamadasPty.length, 1);
  assert.deepEqual(chamadasPty[0].opcoes.env, ambienteDoFilho(envPai, { repo, harnessHome }));
  assert.equal(chamadasPty[0].opcoes.cwd, repo);
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'SSH_AUTH_SOCK']) assert.equal(chamadasPty[0].opcoes.env[k], undefined, k);
  let texto = '';
  h.filho.stdout.on('data', (d) => { texto += d; });
  let codigo;
  h.filho.on('close', (c) => { codigo = c; });
  h.filho.pty.emit('data', 'olá');
  h.filho.pty.emit('exit', { exitCode: 0 });
  assert.equal(texto, 'olá');
  assert.equal(codigo, 0);
  await ad.parar(h);
  assert.equal(h.filho.pty.morto, true);
});

test('transporte PTY sem pacote disponível falha com erro claro, sem cair para o spawn comum', async () => {
  let spawnComum = 0;
  const ad = criarAdaptadorAntigravity({ spawn: () => { spawnComum += 1; return filhoFalso(); }, resolver, carregarPty: () => { throw new Error('sem node-pty'); } });
  const { repo, harnessHome } = ambiente();
  await assert.rejects(ad.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', transporte: 'pty' }), { codigo: 'pty_indisponivel' });
  assert.equal(spawnComum, 0);
});

test('sem_flag: fixture marcada e vetor listado no ADR-0007 (a barreira é o ambiente do filho)', () => {
  assert.equal(fx('permissao_sem_flag').origem, 'sintetica');
  assert.match(fx('permissao_sem_flag').stderr, /nao lista flag de permitir\/negar/);
  const adr = readFileSync(join(RAIZ_SPEC, 'adr', '0007-credencial-residual-do-agente.md'), 'utf8');
  assert.match(adr, /Antigravity sem flag de negação \(`sem_flag`/);
});

test('ok e desconhecido do agy são sintéticos; auth é real', () => {
  assert.equal(fx('ok').origem, 'sintetica');
  assert.equal(fx('desconhecido').origem, 'sintetica');
  assert.equal(fx('auth_modo_plan').origem, 'real');
});
