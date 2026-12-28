import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { criarStore } from '../src/harness-store/index.js';
import { criarPlano, ErroPlano, sha256 } from '../src/plano.js';

const REV = { data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };

async function cenario(extra = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'plano-'));
  const dirHarness = join(raiz, '.harness');
  const eventos = [];
  const store = criarStore({ dirHarness, dono: 'teste', auditar: async (l) => { eventos.push(l); } });
  let t = Date.parse('2026-12-12T10:00:00Z');
  const plano = criarPlano({ store, agora: () => t, ...extra });
  return { raiz, store, plano, eventos, avancar: (ms) => { t += ms; }, fim: () => rmSync(raiz, { recursive: true, force: true }) };
}

test('aprovar grava hashes SHA-256 corretos de spec.md e plan.md', async () => {
  const c = await cenario();
  try {
    await c.plano.gravarSpec('# spec\n');
    await c.plano.gravarPlano('# plano\n');
    await c.plano.gravarRevisao(REV);
    const ap = await c.plano.aprovar({ confirmar: true });
    assert.equal(ap.hashSpec, createHash('sha256').update('# spec\n').digest('hex'));
    assert.equal(ap.hashPlano, createHash('sha256').update('# plano\n').digest('hex'));
    assert.equal(ap.aprovadoPor, 'usuario');
    assert.equal(ap.revisao, 'ok');
    assert.equal(ap.data, '2026-12-12T10:00:00.000Z');
    assert.equal(await c.plano.aprovacaoValida(), true);
    assert.equal(sha256('x'), createHash('sha256').update('x').digest('hex'));
  } finally { c.fim(); }
});

test('so a acao explicita grava a aprovacao', async () => {
  const c = await cenario();
  try {
    await c.plano.gravarSpec('s'); await c.plano.gravarPlano('p'); await c.plano.gravarRevisao(REV);
    for (const arg of [undefined, {}, { confirmar: false }, { confirmar: 'true' }, { confirmar: 1 }]) {
      await assert.rejects(c.plano.aprovar(arg), (e) => e instanceof ErroPlano && e.codigo === 'confirmacao_necessaria');
    }
    assert.equal(await c.store.ler('plan/aprovacao.json'), null);
    assert.equal(await c.plano.aprovacaoValida(), false);
  } finally { c.fim(); }
});

test('aprovar recusa sem spec, plano ou revisao', async () => {
  const c = await cenario();
  try {
    await assert.rejects(c.plano.aprovar({ confirmar: true }), (e) => e.codigo === 'plano_incompleto');
    await c.plano.gravarSpec('s'); await c.plano.gravarPlano('p');
    await assert.rejects(c.plano.aprovar({ confirmar: true }), (e) => e.codigo === 'sem_revisao');
  } finally { c.fim(); }
});

test('revisao falhou e registrada na aprovacao', async () => {
  const c = await cenario();
  try {
    await c.plano.gravarSpec('s'); await c.plano.gravarPlano('p');
    await c.plano.gravarRevisao({ ...REV, resultado: 'falhou' });
    assert.equal((await c.plano.aprovar({ confirmar: true })).revisao, 'falhou');
  } finally { c.fim(); }
});

test('alterar spec.md ou plan.md invalida a aprovacao', async () => {
  for (const alvo of ['spec', 'plano']) {
    const c = await cenario();
    try {
      await c.plano.gravarSpec('s'); await c.plano.gravarPlano('p'); await c.plano.gravarRevisao(REV);
      await c.plano.aprovar({ confirmar: true });
      assert.equal(await c.plano.aprovacaoValida(), true);
      await (alvo === 'spec' ? c.plano.gravarSpec('s2') : c.plano.gravarPlano('p2'));
      assert.equal(await c.plano.aprovacaoValida(), false);
      await (alvo === 'spec' ? c.plano.gravarSpec('s') : c.plano.gravarPlano('p'));
      assert.equal(await c.plano.aprovacaoValida(), true, 'voltar ao conteudo original restaura os hashes');
    } finally { c.fim(); }
  }
});

test('sem aprovacao ou sem arquivos a aprovacao e invalida', async () => {
  const c = await cenario();
  try {
    assert.equal(await c.plano.aprovacaoValida(), false);
    await c.plano.gravarSpec('s'); await c.plano.gravarPlano('p');
    assert.equal(await c.plano.aprovacaoValida(), false);
  } finally { c.fim(); }
});

test('pular contexto, grill e ambos registra etapas_puladas com data', async () => {
  const c = await cenario();
  try {
    assert.deepEqual(await c.plano.pular('contexto'), [{ etapa: 'contexto', data: '2026-12-12T10:00:00.000Z' }]);
    c.avancar(60_000);
    const dois = await c.plano.pular('grill');
    assert.deepEqual(dois.map((e) => e.etapa), ['contexto', 'grill']);
    assert.equal(dois[1].data, '2026-12-12T10:01:00.000Z');
    assert.deepEqual(await c.plano.pular('grill'), dois, 'pular de novo nao duplica');
    assert.deepEqual(await c.plano.etapasPuladas(), dois);
    assert.equal(await c.plano.aprovacaoValida(), false, 'pular nao dispensa a aprovacao');
  } finally { c.fim(); }
});

test('pulos sobrevivem a aprovacao e etapa invalida e recusada', async () => {
  const c = await cenario();
  try {
    await assert.rejects(c.plano.pular('spec'), (e) => e.codigo === 'etapa_invalida');
    await c.plano.pular('contexto'); await c.plano.pular('grill');
    await c.plano.gravarSpec('s'); await c.plano.gravarPlano('p'); await c.plano.gravarRevisao(REV);
    const ap = await c.plano.aprovar({ confirmar: true });
    assert.deepEqual(ap.etapas_puladas.map((e) => e.etapa), ['contexto', 'grill']);
    assert.equal(await c.plano.aprovacaoValida(), true);
  } finally { c.fim(); }
});

test('grill.md e gravado e lido pelo store', async () => {
  const c = await cenario();
  try {
    await c.plano.gravarGrill('## P1\nr\n');
    assert.equal(await c.plano.ler('grill'), '## P1\nr\n');
    assert.equal(await c.plano.ler('spec'), null);
    const r = await c.plano.estado();
    assert.equal(r.aprovacaoValida, false);
    assert.equal(r.grill, '## P1\nr\n');
  } finally { c.fim(); }
});

test('revisao fora do esquema e recusada pelo contrato', async () => {
  const c = await cenario();
  try {
    await assert.rejects(c.plano.gravarRevisao({ resultado: 'ok' }), (e) => e.codigo === 'contrato');
  } finally { c.fim(); }
});
