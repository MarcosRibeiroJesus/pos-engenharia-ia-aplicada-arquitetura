import test from 'node:test';
import assert from 'node:assert/strict';
import { criarBarramento } from '../src/eventos.js';

const AGORA = Date.parse('2026-12-12T10:00:00Z');

test('emitir entrega o evento a todos os assinantes com tipo, dados, id crescente e hora do relógio injetado', () => {
  const b = criarBarramento({ agora: () => AGORA });
  const a = []; const c = [];
  b.assinar((e) => a.push(e));
  b.assinar((e) => c.push(e));
  b.emitir('troca', { tarefa: 'T-1' });
  b.emitir('parada', {});
  assert.equal(a.length, 2);
  assert.deepEqual(a, c);
  assert.equal(a[0].tipo, 'troca');
  assert.deepEqual(a[0].dados, { tarefa: 'T-1' });
  assert.equal(a[0].em, new Date(AGORA).toISOString());
  assert.equal(a[1].id, a[0].id + 1);
});

test('assinar devolve a função que cancela; assinante com erro não derruba os outros', () => {
  const b = criarBarramento({ agora: () => AGORA });
  const vistos = [];
  const cancela = b.assinar((e) => vistos.push(['a', e.tipo]));
  b.assinar(() => { throw new Error('quebrou'); });
  b.assinar((e) => vistos.push(['c', e.tipo]));
  b.emitir('x', {});
  cancela();
  b.emitir('y', {});
  assert.deepEqual(vistos, [['a', 'x'], ['c', 'x'], ['c', 'y']]);
});

test('assinar exige função; filtro opcional por tipo', () => {
  const b = criarBarramento({ agora: () => AGORA });
  assert.throws(() => b.assinar('x'), TypeError);
  const v = [];
  b.assinar((e) => v.push(e.tipo), { tipo: 'troca' });
  b.emitir('outro', {}); b.emitir('troca', {});
  assert.deepEqual(v, ['troca']);
});

// T080: transmissão para WebSocket
import { EventEmitter } from 'node:events';
import { transmitirParaSocket } from '../src/eventos.js';

function socketFalso({ buffered = 0 } = {}) {
  const ws = new EventEmitter();
  Object.assign(ws, { readyState: 1, bufferedAmount: buffered, enviados: [], fechado: null,
    send(m) { this.enviados.push(JSON.parse(m)); }, close(c, m) { this.fechado = { c, m }; this.readyState = 3; } });
  return ws;
}

test('T080: o socket recebe só tarefa, agente e troca, em JSON, e fechar cancela as assinaturas', () => {
  const b = criarBarramento({ agora: () => AGORA });
  const ws = socketFalso();
  transmitirParaSocket(b, ws);
  b.emitir('tarefa', { tarefa: 'T-001' });
  b.emitir('agente', { tarefa: 'T-001' });
  b.emitir('troca', { tarefa: 'T-001' });
  b.emitir('interno', { x: 1 });
  assert.deepEqual(ws.enviados.map((e) => e.tipo), ['tarefa', 'agente', 'troca']);
  ws.emit('close');
  b.emitir('tarefa', { tarefa: 'T-002' });
  assert.equal(ws.enviados.length, 3);
  assert.equal(b.assinar(() => {}) instanceof Function, true);
});

test('T080: cliente lento (bufferedAmount acima do limite) e fechado e deixa de assinar', () => {
  const b = criarBarramento({ agora: () => AGORA });
  const ws = socketFalso({ buffered: 5000 });
  transmitirParaSocket(b, ws, { limiteBuffer: 1000 });
  b.emitir('tarefa', {});
  assert.equal(ws.enviados.length, 0);
  assert.equal(ws.fechado.c, 1013);
  ws.readyState = 1;
  b.emitir('tarefa', {});
  assert.equal(ws.enviados.length, 0, 'assinatura cancelada');
});
