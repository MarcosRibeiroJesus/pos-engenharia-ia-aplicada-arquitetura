// T050: contrato da interface do motor de chat com o motor gravado (RF-122, RNF-105, Art. III).
// Offline: só lê fixtures; nenhum CLI é executado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIAS_ERRO, interpretarSaidaClaude } from '../src/motor-chat/interface.js';
import { criarMotorGravado } from '../src/motor-chat/motor-gravado.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const ESQUEMA = { type: 'object', properties: { resposta: { type: 'string' } }, required: ['resposta'] };

test('1º envio devolve resposta, session_id e saída estruturada gravados', async () => {
  const motor = criarMotorGravado();
  const r = await motor.enviar({ mensagem: 'oi', esquema: ESQUEMA });
  assert.equal(r.ok, true);
  assert.equal(r.sessionId, '0f573c70-f027-40a3-b847-a55a9bac85af');
  assert.deepEqual(r.estruturado, { resposta: 'ok' });
  assert.equal(typeof r.texto, 'string');
});

test('2º envio com o session_id devolvido retoma a mesma sessão', async () => {
  const motor = criarMotorGravado();
  const a = await motor.enviar({ mensagem: 'oi', esquema: ESQUEMA });
  const b = await motor.enviar({ sessionId: a.sessionId, mensagem: 'de novo', esquema: ESQUEMA });
  assert.equal(b.ok, true);
  assert.equal(b.sessionId, a.sessionId);
});

test('sem esquema não há saída estruturada exigida', async () => {
  const motor = criarMotorGravado();
  const r = await motor.enviar({ mensagem: 'oi' });
  assert.equal(r.ok, true);
});

test('erro: saída fora do esquema', async () => {
  const motor = criarMotorGravado({ roteiro: ['fora_do_esquema'] });
  const r = await motor.enviar({ mensagem: 'oi', esquema: ESQUEMA });
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'fora_do_esquema');
  assert.equal(r.retentavel, true);
  assert.ok(r.mensagem.length > 0);
});

test('erro: sessão inexistente', async () => {
  const motor = criarMotorGravado();
  const r = await motor.enviar({ sessionId: 'nao-existe', mensagem: 'oi' });
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'sessao_inexistente');
  assert.equal(r.retentavel, false);
});

test('erro: cota do principal esgotada', async () => {
  const motor = criarMotorGravado({ roteiro: ['cota_esgotada'] });
  const r = await motor.enviar({ mensagem: 'oi' });
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'cota_esgotada');
  assert.equal(r.retentavel, false);
});

test('erro: autenticação', async () => {
  const motor = criarMotorGravado({ roteiro: ['autenticacao'] });
  const r = await motor.enviar({ mensagem: 'oi' });
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'autenticacao');
  assert.equal(r.retentavel, false);
});

test('mensagem vazia é recusada como validação, sem consumir o roteiro', async () => {
  const motor = criarMotorGravado();
  const r = await motor.enviar({ mensagem: '  ' });
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'validacao');
});

test('fixture ausente do roteiro vira erro explícito, não resposta inventada', async () => {
  const motor = criarMotorGravado({ roteiro: ['nao_gravada'] });
  await assert.rejects(() => motor.enviar({ mensagem: 'oi' }), /nao_gravada/);
});

test('categorias de erro são as cinco do contrato', () => {
  assert.deepEqual([...CATEGORIAS_ERRO].sort(), ['autenticacao', 'cota_esgotada', 'fora_do_esquema', 'sessao_inexistente', 'validacao']);
});

test('interpretarSaidaClaude: saída ilegível vira erro, nunca exceção', () => {
  const r = interpretarSaidaClaude('isto não é json', 1, ESQUEMA);
  assert.equal(r.ok, false);
});

test('fixtures sintéticas do motor ficam marcadas como sintéticas', async () => {
  const { readFileSync } = await import('node:fs');
  for (const n of ['fora_do_esquema', 'sessao_inexistente', 'autenticacao']) {
    const f = JSON.parse(readFileSync(join(AQUI, 'fixtures', 'motor-chat', `${n}.json`), 'utf8'));
    assert.equal(f.origem, 'sintetica');
  }
});
