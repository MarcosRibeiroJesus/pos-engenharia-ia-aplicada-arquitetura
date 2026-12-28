// T063: especificidades do Copilot CLI (argv, JSON Lines). O contrato comum está em adaptadores.contrato.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montarArgvCopilot, classificarCopilot } from '../src/adaptadores/copilot.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(readFileSync(join(AQUI, 'fixtures', 'cli', 'copilot', `${n}.json`), 'utf8'));
const variadica = (args, flag) => {
  const i = args.indexOf(flag);
  const v = [];
  for (let j = i + 1; i >= 0 && j < args.length && !args[j].startsWith('--'); j += 1) v.push(args[j]);
  return v;
};

test('o prompt vem logo depois de -p (flags variádicas não o engolem)', () => {
  const a = montarArgvCopilot({ prompt: 'faça X' });
  assert.deepEqual(a.slice(0, 2), ['-p', 'faça X']);
});

test('restrito: allow-tool com uma regra por subcomando git, nunca shell(git:*) nem allow-all', () => {
  const a = montarArgvCopilot({ prompt: 'P', comandosTeste: ['npm test'] });
  const perm = variadica(a, '--allow-tool');
  assert.deepEqual(perm.filter((p) => p.startsWith('shell(git ')).sort(),
    ['status', 'diff', 'log', 'show', 'add', 'commit', 'restore', 'switch'].map((s) => `shell(git ${s})`).sort());
  assert.ok(perm.includes('shell(npm test)'));
  assert.ok(perm.includes('write'));
  assert.ok(!a.includes('--allow-all-tools') && !a.includes('--allow-all') && !a.includes('--yolo'));
});

test('negação cobre push, remote, gh, env e ssh também no perfil amplo; o MCP embutido fica desligado nos dois', () => {
  for (const perfil of ['restrito', 'amplo']) {
    const a = montarArgvCopilot({ prompt: 'P', perfil });
    assert.deepEqual(variadica(a, '--deny-tool'), ['shell(git push)', 'shell(git remote)', 'shell(gh)', 'shell(env)', 'shell(ssh)'], perfil);
    assert.ok(a.includes('--disable-builtin-mcps'), perfil);
  }
});

test('amplo usa --allow-all-tools e não traz a lista allow-tool', () => {
  const a = montarArgvCopilot({ prompt: 'P', perfil: 'amplo' });
  assert.ok(a.includes('--allow-all-tools'));
  assert.ok(!a.includes('--allow-tool'));
});

test('perfil desconhecido cai no restrito (amplo só explícito)', () => {
  assert.ok(!montarArgvCopilot({ prompt: 'P', perfil: 'tanto-faz' }).includes('--allow-all-tools'));
});

test('retomada: --resume=<id> num único token', () => {
  assert.ok(montarArgvCopilot({ prompt: 'P', sessaoId: 'abc' }).includes('--resume=abc'));
  assert.ok(!montarArgvCopilot({ prompt: 'P' }).some((x) => x.startsWith('--resume')));
});

test('ok real: sessão e texto vêm do JSON Lines (evento result e assistant.message)', () => {
  const f = fx('ok');
  assert.equal(f.origem, 'real');
  const r = classificarCopilot({ codigo: f.codigo, stdout: f.stdout, stderr: f.stderr });
  assert.equal(r.categoria, 'ok');
  assert.equal(r.sessaoId, '4eb7540a-1a68-43b6-b7ae-580175370a24');
  assert.equal(r.resultado, 'ok');
});

test('evento result com exitCode diferente de 0 não é ok', () => {
  const out = '{"type":"result","sessionId":"s","exitCode":1}\n';
  assert.notEqual(classificarCopilot({ codigo: 0, stdout: out, stderr: '' }).categoria, 'ok');
});

test('cota, auth e desconhecido são sintéticos', () => {
  for (const n of ['cota_esgotada', 'auth', 'desconhecido']) assert.equal(fx(n).origem, 'sintetica', n);
});
