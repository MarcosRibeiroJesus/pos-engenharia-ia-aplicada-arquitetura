import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarStore } from '../src/harness-store/index.js';
import { criarPlano } from '../src/plano.js';
import { criarTarefas, ErroTarefa } from '../src/tarefas.js';

const REV = { data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };
const PAR = { agente: 'claude-code', modelo: 'sonnet' };
const PRINCIPAL = { agente: 'claude-code', modelo: 'opus' };
const SECOES = ['Projeto e branch', 'Tarefa', 'De', 'Para', 'Motivo', 'Feito e testado', 'Falta', 'Arquivos tocados', 'Comandos de teste e último resultado', 'Decisões aplicadas', 'Perguntas abertas', 'Data'];
const HANDOFF = `# Handoff\n\n${SECOES.map((n) => `## ${n}\n${n === 'Motivo' ? 'redirecionamento' : 'x'}\n`).join('\n')}`;
const BASE = { id: 'T-001', titulo: 'Primeira', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }], responsavel: null };
const VALIDACAO = {
  commit: 'abcdef1', testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }],
  criterios: [{ id: 'c1', atendido: true, evidencia: 'teste verde' }], validador: PRINCIPAL, data: '2026-12-12T10:00:00.000Z',
};

async function cenario({ aprovar = true } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'tarefas-'));
  const dirHarness = join(raiz, '.harness');
  const eventos = [];
  const auditar = async (l) => { eventos.push(l); };
  const store = criarStore({ dirHarness, dono: 'teste', auditar });
  let t = Date.parse('2026-12-12T10:00:00Z');
  const agora = () => t;
  const plano = criarPlano({ store, agora });
  if (aprovar) {
    await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
    await plano.aprovar({ confirmar: true });
  }
  const tarefas = criarTarefas({ store, plano, agora, auditar, dirHarness, ehPrincipal: (par) => par.modelo === 'opus' });
  return {
    raiz, dirHarness, store, plano, tarefas, eventos, avancar: (ms) => { t += ms; },
    fim: () => rmSync(raiz, { recursive: true, force: true }),
  };
}
const ir = (c, id, para, extra = {}) => c.tarefas.transicionar(id, para, { por: 'harness', ator: 'harness', motivo: 'x', ...extra });

async function emAndamento(c, id = 'T-001') {
  await c.tarefas.criar({ ...BASE, id });
  await ir(c, id, 'em_andamento', { responsavel: PAR });
}

test('gate de inicio: sem aprovacao pendente -> em_andamento e recusado', async () => {
  const c = await cenario({ aprovar: false });
  try {
    await c.tarefas.criar(BASE);
    await assert.rejects(ir(c, 'T-001', 'em_andamento', { responsavel: PAR }), (e) => e instanceof ErroTarefa && e.codigo === 'sem_aprovacao');
    assert.equal((await c.tarefas.ler('T-001')).status, 'pendente');
  } finally { c.fim(); }
});

test('gate de inicio: hash diferente (plano alterado) recusa', async () => {
  const c = await cenario();
  try {
    await c.tarefas.criar(BASE);
    await c.plano.gravarPlano('plano alterado');
    await assert.rejects(ir(c, 'T-001', 'em_andamento', { responsavel: PAR }), (e) => e.codigo === 'sem_aprovacao');
  } finally { c.fim(); }
});

test('gate de inicio: exige responsavel; com aprovacao valida inicia e grava historico', async () => {
  const c = await cenario();
  try {
    await c.tarefas.criar(BASE);
    await assert.rejects(ir(c, 'T-001', 'em_andamento'), (e) => e.codigo === 'sem_responsavel');
    const t = await ir(c, 'T-001', 'em_andamento', { responsavel: PAR });
    assert.equal(t.status, 'em_andamento');
    assert.deepEqual(t.responsavel, PAR);
    assert.deepEqual(t.historico.map((h) => [h.de, h.para]), [[null, 'pendente'], ['pendente', 'em_andamento']]);
    assert.equal(t.historico[1].data, '2026-12-12T10:00:00.000Z');
  } finally { c.fim(); }
});

test('transicoes validas da tabela', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    await ir(c, 'T-001', 'em_validacao', { ator: 'agente' });
    const k = await ir(c, 'T-001', 'concluida', { ator: 'principal', por: 'principal', validacao: VALIDACAO });
    assert.equal(k.status, 'concluida');
    assert.deepEqual(k.validacao, VALIDACAO);

    await emAndamento(c, 'T-002');
    await c.store.escrever('handoff.md', HANDOFF);
    await ir(c, 'T-002', 'pendente');
    await ir(c, 'T-002', 'em_andamento', { responsavel: PAR });
    await ir(c, 'T-002', 'bloqueada', { ator: 'agente', bloqueio: { motivo: 'espera', desde: '2026-12-12T10:00:00.000Z' } });
    await ir(c, 'T-002', 'pendente', { ator: 'usuario' });

    await emAndamento(c, 'T-003');
    await ir(c, 'T-003', 'em_validacao', { ator: 'harness' });
    await ir(c, 'T-003', 'reprovada', { ator: 'harness' });
    await ir(c, 'T-003', 'em_andamento', { responsavel: PAR });
    await ir(c, 'T-003', 'cancelada', { ator: 'usuario' });
    assert.equal((await c.tarefas.ler('T-003')).status, 'cancelada');
  } finally { c.fim(); }
});

test('transicoes fora da tabela sao recusadas', async () => {
  const c = await cenario();
  try {
    await c.tarefas.criar(BASE);
    for (const para of ['concluida', 'em_validacao', 'reprovada', 'bloqueada']) {
      await assert.rejects(ir(c, 'T-001', para, { ator: 'principal', validacao: VALIDACAO }), (e) => e.codigo === 'transicao_invalida', para);
    }
    await emAndamento(c, 'T-002');
    await assert.rejects(ir(c, 'T-002', 'concluida', { ator: 'principal', validacao: VALIDACAO }), (e) => e.codigo === 'transicao_invalida');
    await ir(c, 'T-002', 'em_validacao', { ator: 'agente' });
    await ir(c, 'T-002', 'concluida', { ator: 'principal', validacao: VALIDACAO });
    // concluida e terminal: nem cancelar, nem voltar pela API
    for (const para of ['cancelada', 'em_validacao', 'em_andamento', 'pendente']) {
      await assert.rejects(ir(c, 'T-002', para, { ator: 'usuario' }), (e) => ['transicao_invalida', 'ator_nao_permitido'].includes(e.codigo), para);
    }
    await ir(c, 'T-001', 'cancelada', { ator: 'usuario' });
    await assert.rejects(ir(c, 'T-001', 'pendente', { ator: 'usuario' }), (e) => e.codigo === 'transicao_invalida');
  } finally { c.fim(); }
});

test('so o principal conclui; agente e harness nao', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    await ir(c, 'T-001', 'em_validacao', { ator: 'agente' });
    for (const ator of ['agente', 'harness', 'usuario']) {
      await assert.rejects(ir(c, 'T-001', 'concluida', { ator, validacao: VALIDACAO }), (e) => e.codigo === 'ator_nao_permitido', ator);
    }
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
  } finally { c.fim(); }
});

test('conclusao exige validacao satisfatoria (RF-124)', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    await ir(c, 'T-001', 'em_validacao', { ator: 'agente' });
    const conc = (validacao) => ir(c, 'T-001', 'concluida', { ator: 'principal', validacao });
    await assert.rejects(conc(undefined), (e) => e.codigo === 'validacao_insuficiente');
    await assert.rejects(conc({ ...VALIDACAO, testes: [{ comando: 'npm test', codigo: 1, resumo: 'falhou' }] }), (e) => e.codigo === 'validacao_insuficiente');
    await assert.rejects(conc({ ...VALIDACAO, criterios: [{ id: 'c1', atendido: false, evidencia: 'nao' }] }), (e) => e.codigo === 'validacao_insuficiente');
    await assert.rejects(conc({ ...VALIDACAO, criterios: [{ id: 'c1', atendido: true, evidencia: '' }] }), (e) => e.codigo === 'validacao_insuficiente');
    await assert.rejects(conc({ ...VALIDACAO, criterios: [] }), (e) => e.codigo === 'validacao_insuficiente');
    await assert.rejects(conc({ ...VALIDACAO, validador: PAR }), (e) => e.codigo === 'validacao_insuficiente');
    await c.plano.gravarPlano('alterado depois');
    await assert.rejects(conc(VALIDACAO), (e) => e.codigo === 'plano_alterado');
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
  } finally { c.fim(); }
});

test('motivo e bloqueio obrigatorios onde a tabela pede', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    await assert.rejects(ir(c, 'T-001', 'bloqueada', { ator: 'agente' }), (e) => e.codigo === 'bloqueio_obrigatorio');
    await assert.rejects(ir(c, 'T-001', 'cancelada', { ator: 'usuario', motivo: '' }), (e) => e.codigo === 'motivo_obrigatorio');
  } finally { c.fim(); }
});

test('historico so de acrescimo: cada transicao preserva o prefixo', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    const a = (await c.tarefas.ler('T-001')).historico;
    await ir(c, 'T-001', 'em_validacao', { ator: 'agente' });
    const b = (await c.tarefas.ler('T-001')).historico;
    assert.equal(b.length, a.length + 1);
    assert.deepEqual(b.slice(0, a.length), a);
    // objeto devolvido e copia: mexer nele nao altera o arquivo
    const t = await c.tarefas.ler('T-001');
    t.historico.length = 0;
    assert.equal((await c.tarefas.ler('T-001')).historico.length, b.length);
  } finally { c.fim(); }
});

test('INDEX.md e derivado: uma linha por tarefa e regenerado igual do zero', async () => {
  const c = await cenario();
  try {
    await emAndamento(c, 'T-002');
    await c.tarefas.criar({ ...BASE, id: 'T-001', titulo: 'com | pipe' });
    const idx = await c.store.ler('tasks/INDEX.md');
    assert.match(idx, /T-001/);
    assert.match(idx, /T-002.*em_andamento.*claude-code\/sonnet/);
    assert.ok(idx.indexOf('T-001') < idx.indexOf('T-002'));
    assert.doesNotMatch(idx, /com \| pipe/);
    writeFileSync(join(c.dirHarness, 'tasks', 'INDEX.md'), 'lixo editado a mao\n');
    await c.tarefas.regenerarIndice();
    assert.equal(await c.store.ler('tasks/INDEX.md'), idx);
  } finally { c.fim(); }
});

test('autocorrecao: concluida gravada direto sem validacao volta a em_validacao e audita', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    const arq = join(c.dirHarness, 'tasks', 'T-001.json');
    const t = JSON.parse(readFileSync(arq, 'utf8'));
    t.status = 'concluida';
    writeFileSync(arq, JSON.stringify(t));
    c.avancar(1000);
    const lida = await c.tarefas.ler('T-001');
    assert.equal(lida.status, 'em_validacao');
    const h = lida.historico.at(-1);
    assert.deepEqual([h.de, h.para, h.por], ['concluida', 'em_validacao', 'harness']);
    const ev = c.eventos.filter((e) => e.tipo === 'conclusao_invalida');
    assert.equal(ev.length, 1);
    assert.equal(ev[0].tarefa, 'T-001');
    assert.ok(ev[0].motivo.length > 0);
    assert.ok(ev[0].id && ev[0].data);
    // idempotente: nova leitura nao audita de novo
    await c.tarefas.ler('T-001');
    assert.equal(c.eventos.filter((e) => e.tipo === 'conclusao_invalida').length, 1);
    assert.match(await c.store.ler('tasks/INDEX.md'), /T-001.*em_validacao/);
  } finally { c.fim(); }
});

test('autocorrecao: concluida valida com plano alterado volta com motivo plano_alterado; listar tambem corrige', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    await ir(c, 'T-001', 'em_validacao', { ator: 'agente' });
    await ir(c, 'T-001', 'concluida', { ator: 'principal', validacao: VALIDACAO });
    assert.equal((await c.tarefas.ler('T-001')).status, 'concluida');
    await c.plano.gravarSpec('spec mudou');
    const todas = await c.tarefas.listar();
    assert.equal(todas[0].status, 'em_validacao');
    assert.match(c.eventos.find((e) => e.tipo === 'conclusao_invalida').motivo, /plano_alterado/);
  } finally { c.fim(); }
});

test('ler tarefa inexistente: nao_encontrada; criar duplicada recusa', async () => {
  const c = await cenario();
  try {
    await assert.rejects(c.tarefas.ler('T-009'), (e) => e.codigo === 'nao_encontrada');
    await c.tarefas.criar(BASE);
    await assert.rejects(c.tarefas.criar(BASE), (e) => e.codigo === 'ja_existe');
  } finally { c.fim(); }
});

test('ehPrincipal e obrigatorio: sem ele criarTarefas falha na criacao', async () => {
  const c = await cenario();
  try {
    const base = { store: c.store, plano: c.plano, auditar: async () => {} };
    assert.throws(() => criarTarefas(base), (e) => e instanceof TypeError && /ehPrincipal/.test(e.message));
    assert.throws(() => criarTarefas({ ...base, ehPrincipal: true }), /ehPrincipal/);
  } finally { c.fim(); }
});

test('devolucao em_andamento -> pendente exige handoff gravado (sem_handoff)', async () => {
  const c = await cenario();
  try {
    await emAndamento(c);
    await assert.rejects(ir(c, 'T-001', 'pendente'), (e) => e instanceof ErroTarefa && e.codigo === 'sem_handoff');
    writeFileSync(join(c.dirHarness, 'handoff.md'), '# editado a mao, sem secoes\n');
    await assert.rejects(ir(c, 'T-001', 'pendente'), (e) => e.codigo === 'sem_handoff');
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_andamento');
    await c.store.escrever('handoff.md', HANDOFF);
    assert.equal((await ir(c, 'T-001', 'pendente')).status, 'pendente');
  } finally { c.fim(); }
});

test('T080: aoMudar e chamado depois de cada gravacao (criar e transicionar), nunca em leitura sem mudanca', async () => {
  const c = await cenario();
  try {
    const vistos = [];
    const t2 = criarTarefas({ store: c.store, plano: c.plano, auditar: async () => {}, dirHarness: c.dirHarness, ehPrincipal: () => true, aoMudar: (t) => vistos.push([t.id, t.status]) });
    await t2.criar(BASE);
    await t2.transicionar(BASE.id, 'em_andamento', { ator: 'harness', por: 'harness', motivo: 'x', responsavel: PAR });
    await t2.ler(BASE.id);
    assert.deepEqual(vistos, [[BASE.id, 'pendente'], [BASE.id, 'em_andamento']]);
  } finally { c.fim(); }
});
