// T061: especificidades do Codex (argv, JSON Lines). O contrato comum está em adaptadores.contrato.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montarArgvCodex, classificarCodex, lerEventos } from '../src/adaptadores/codex.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const fx = (n) => JSON.parse(readFileSync(join(AQUI, 'fixtures', 'cli', 'codex', `${n}.json`), 'utf8'));

test('argv inicial: exec --json com sandbox restrito e o prompt por último', () => {
  assert.deepEqual(montarArgvCodex({ prompt: 'P' }), ['exec', '--json', '--sandbox', 'workspace-write', 'P']);
});

test('argv de retomada: exec resume com a sessão antes do prompt', () => {
  assert.deepEqual(montarArgvCodex({ prompt: 'P', sessaoId: 'S1' }), ['exec', 'resume', '--json', '--sandbox', 'workspace-write', 'S1', 'P']);
});

test('perfil amplo só quando pedido explicitamente', () => {
  assert.ok(montarArgvCodex({ prompt: 'P', perfil: 'amplo' }).includes('danger-full-access'));
  assert.ok(!montarArgvCodex({ prompt: 'P' }).includes('danger-full-access'));
  assert.ok(!montarArgvCodex({ prompt: 'P', perfil: 'qualquer' }).includes('danger-full-access'));
});

test('JSON Lines: ignora ruído e linha truncada', () => {
  const ev = lerEventos('log solto\n{"type":"a"}\n{"type":"b"\n{"type":"c"}\n');
  assert.deepEqual(ev.map((e) => e.type), ['a', 'c']);
});

test('ok traz o id da sessão (thread) e o texto final', () => {
  const f = fx('ok');
  const r = classificarCodex({ codigo: f.codigo, stdout: f.stdout, stderr: f.stderr });
  assert.equal(r.categoria, 'ok');
  assert.equal(r.sessaoId, '019f0000-0000-7000-8000-000000000001');
  assert.equal(r.resultado, 'ok');
});

test('código 0 sem turn.completed, ou com evento de erro, não é ok', () => {
  assert.notEqual(classificarCodex({ codigo: 0, stdout: '', stderr: '' }).categoria, 'ok');
  const comErro = '{"type":"turn.completed"}\n{"type":"error","message":"hit your usage limit"}\n';
  assert.equal(classificarCodex({ codigo: 0, stdout: comErro, stderr: '' }).categoria, 'cota_esgotada');
});

test('as fixtures do Codex estão marcadas como sintéticas (CLI não instalado)', () => {
  for (const n of ['ok', 'auth', 'cota_esgotada', 'desconhecido']) assert.equal(fx(n).origem, 'sintetica', n);
});
