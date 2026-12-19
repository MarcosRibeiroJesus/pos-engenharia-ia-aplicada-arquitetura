// T051: contrato do motor CLI (claude -p) com executável falso (RF-122, RNF-107, RNF-105).
// Nenhum claude real é chamado: o executor é injetado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarMotorCli, ambienteDoMotor, ARGS_RESTRITOS } from '../src/motor-chat/motor-cli.js';

const ESQUEMA = { type: 'object', properties: { resposta: { type: 'string' } }, required: ['resposta'] };
const ID1 = '0f573c70-f027-40a3-b847-a55a9bac85af';

function saida(obj, extra = {}) {
  return { stdout: JSON.stringify(obj), stderr: '', codigo: 0, ...extra };
}
const ok = (id, extra = {}) => saida({ is_error: false, result: 'ok', session_id: id, total_cost_usd: 0, ...extra });

function criar(respostas, opts = {}) {
  const chamadas = [];
  const executar = async (c) => {
    chamadas.push(c);
    const r = respostas.shift();
    return typeof r === 'function' ? r(c) : r;
  };
  const motor = criarMotorCli({ executar, binario: 'claude', env: { PATH: '/x' }, ...opts });
  return { motor, chamadas };
}

test('1º envio: argv exato, prompt logo depois de -p, sem --resume e sem --json-schema', async () => {
  const { motor, chamadas } = criar([ok(ID1)]);
  const r = await motor.enviar({ mensagem: 'oi' });
  assert.equal(r.ok, true);
  assert.equal(r.sessionId, ID1);
  assert.deepEqual(chamadas[0].args, ['-p', 'oi', '--output-format', 'json', ...ARGS_RESTRITOS]);
  assert.ok(!chamadas[0].args.includes('--resume'));
  assert.ok(!chamadas[0].args.includes('--json-schema'));
  assert.ok(ARGS_RESTRITOS.includes('--restricted') && ARGS_RESTRITOS.includes('dontAsk'));
});

test('2º envio usa --resume com o session_id do 1º; --json-schema só com esquema', async () => {
  const { motor, chamadas } = criar([
    ok(ID1),
    saida({ is_error: false, result: 'ok', session_id: ID1, structured_output: { resposta: 'ok' } }),
  ]);
  await motor.enviar({ mensagem: 'oi' });
  const r = await motor.enviar({ sessionId: ID1, mensagem: 'de novo', esquema: ESQUEMA });
  assert.deepEqual(r.estruturado, { resposta: 'ok' });
  assert.deepEqual(chamadas[1].args, [
    '-p', 'de novo', '--resume', ID1, '--output-format', 'json',
    '--json-schema', JSON.stringify(ESQUEMA), ...ARGS_RESTRITOS,
  ]);
  assert.equal(r.aviso, undefined);
});

test('session_id devolvido diferente do enviado: aviso e grava o novo', async () => {
  const { motor } = criar([ok('outro-id')]);
  const r = await motor.enviar({ sessionId: ID1, mensagem: 'oi' });
  assert.equal(r.ok, true);
  assert.equal(r.sessionId, 'outro-id');
  assert.match(r.aviso, /session_id/);
});

test('ambiente do filho sem ANTHROPIC_API_KEY mesmo com ela no pai; stdin fechado; sem shell', async () => {
  const pai = { PATH: '/x', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', GH_TOKEN: 't', MEU_SECRET: 's', HOME: '/h' };
  const { motor, chamadas } = criar([ok(ID1)], { env: pai });
  await motor.enviar({ mensagem: 'oi' });
  const env = chamadas[0].env;
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.GH_TOKEN, undefined);
  assert.equal(env.MEU_SECRET, undefined);
  assert.equal(env.PATH, '/x');
  assert.equal(env.HOME, '/h');
  assert.equal(pai.ANTHROPIC_API_KEY, 'k');
  assert.equal(ambienteDoMotor({ ANTHROPIC_AUTH_TOKEN: 'x', GEMINI_API_KEY: 'y', A: '1' }).A, '1');
});

test('duas mensagens do mesmo projeto não rodam em paralelo; projetos diferentes sim', async () => {
  let ativos = 0;
  let maximo = 0;
  const lento = async () => {
    ativos += 1;
    maximo = Math.max(maximo, ativos);
    await new Promise((r) => setTimeout(r, 20));
    ativos -= 1;
    return ok(ID1);
  };
  const { motor } = criar([lento, lento]);
  await Promise.all([motor.enviar({ projeto: 'p', mensagem: 'a' }), motor.enviar({ projeto: 'p', mensagem: 'b' })]);
  assert.equal(maximo, 1);

  ativos = 0;
  maximo = 0;
  const outro = criar([lento, lento]);
  await Promise.all([outro.motor.enviar({ projeto: 'p', mensagem: 'a' }), outro.motor.enviar({ projeto: 'q', mensagem: 'b' })]);
  assert.equal(maximo, 2);
});

test('falha na fila não trava o próximo envio; mensagem vazia é recusada sem executar', async () => {
  const { motor, chamadas } = criar([() => { throw new Error('boom'); }, ok(ID1)]);
  await assert.rejects(motor.enviar({ projeto: 'p', mensagem: 'a' }));
  const r = await motor.enviar({ projeto: 'p', mensagem: 'b' });
  assert.equal(r.ok, true);
  const v = await motor.enviar({ mensagem: '  ' });
  assert.equal(v.categoria, 'validacao');
  assert.equal(chamadas.length, 2);
});

test('erro do CLI vira valor com categoria (cota esgotada)', async () => {
  const { motor } = criar([saida({ is_error: true, result: 'Claude usage limit reached' }, { codigo: 1 })]);
  const r = await motor.enviar({ mensagem: 'oi' });
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'cota_esgotada');
});
