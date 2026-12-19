// T073 (RF-125, H5.f): reacao ao evento de arquivo da tarefa editada a mao.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarStore } from '../src/harness-store/index.js';
import { criarPlano } from '../src/plano.js';
import { criarTarefas } from '../src/tarefas.js';
import { criarObservadorTarefas } from '../src/observador-tarefas.js';

const REV = { data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };
const BASE = { id: 'T-001', titulo: 'P', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }], responsavel: null };

async function cenario() {
  const raiz = mkdtempSync(join(tmpdir(), 'obs-tarefas-'));
  const dirHarness = join(raiz, '.harness');
  const eventos = [];
  const auditar = async (l) => { eventos.push(l); };
  const store = criarStore({ dirHarness, dono: 'teste', auditar });
  const plano = criarPlano({ store });
  await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
  await plano.aprovar({ confirmar: true });
  const tarefas = criarTarefas({ store, plano, auditar, dirHarness, ehPrincipal: (p) => p.modelo === 'opus' });
  await tarefas.criar(BASE);
  await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', por: 'harness', motivo: 'x', responsavel: { agente: 'claude-code', modelo: 'sonnet' } });
  const watchers = [];
  const watch = (dir, opcoes, ouvinte) => { const w = { dir, ouvinte, fechado: false, close() { this.fechado = true; } }; watchers.push(w); return w; };
  const timers = [];
  const agendar = (fn, ms) => { const t = { fn, ms, cancelado: false }; timers.push(t); return t; };
  const cancelar = (t) => { t.cancelado = true; };
  const disparar = async () => { for (const t of timers.splice(0)) if (!t.cancelado) await t.fn(); };
  const editarAMao = () => {
    const arq = join(dirHarness, 'tasks', 'T-001.json');
    const t = JSON.parse(readFileSync(arq, 'utf8')); t.status = 'concluida'; writeFileSync(arq, JSON.stringify(t));
  };
  return { raiz, dirHarness, tarefas, eventos, watchers, watch, agendar, cancelar, disparar, editarAMao, fim: () => rmSync(raiz, { recursive: true, force: true }) };
}
const obs = (c, extra = {}) => criarObservadorTarefas({ tarefas: c.tarefas, dirHarness: c.dirHarness, watch: c.watch, agendar: c.agendar, cancelar: c.cancelar, debounceMs: 50, ...extra });

test('evento de arquivo: concluida a mao volta a em_validacao com uma auditoria; rajada vira uma leitura', async () => {
  const c = await cenario();
  try {
    const o = obs(c); o.iniciar();
    assert.equal(c.watchers.length, 1);
    assert.equal(c.watchers[0].dir, join(c.dirHarness, 'tasks'));
    c.editarAMao();
    c.watchers[0].ouvinte('change', 'T-001.json');
    c.watchers[0].ouvinte('rename', 'T-001.json');
    assert.equal(c.eventos.filter((e) => e.tipo === 'conclusao_invalida').length, 0, 'so reage depois do debounce');
    await c.disparar();
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
    assert.equal(c.eventos.filter((e) => e.tipo === 'conclusao_invalida').length, 1);
    // evento repetido (o proprio harness gravou): sem nova auditoria
    c.watchers[0].ouvinte('change', 'T-001.json');
    await c.disparar();
    assert.equal(c.eventos.filter((e) => e.tipo === 'conclusao_invalida').length, 1);
    o.parar();
    assert.equal(c.watchers[0].fechado, true);
  } finally { c.fim(); }
});

test('ignora INDEX.md, temporarios e nomes fora do padrao; nome nulo reexamina todas', async () => {
  const c = await cenario();
  try {
    const o = obs(c); o.iniciar();
    c.editarAMao();
    for (const n of ['INDEX.md', 'T-001.json.tmp', '../x.json', 'T-1.json']) c.watchers[0].ouvinte('change', n);
    await c.disparar();
    assert.equal(c.eventos.length, 0);
    c.watchers[0].ouvinte('change', null);
    await c.disparar();
    assert.equal(c.eventos.filter((e) => e.tipo === 'conclusao_invalida').length, 1);
    o.parar();
  } finally { c.fim(); }
});

test('falha na leitura nao derruba o observador e e reportada em aoErro; iniciar duas vezes nao duplica', async () => {
  const c = await cenario();
  try {
    const erros = [];
    const o = obs(c, { aoErro: (e) => erros.push(e) }); o.iniciar(); o.iniciar();
    assert.equal(c.watchers.length, 1);
    writeFileSync(join(c.dirHarness, 'tasks', 'T-001.json'), '{ quebrado');
    c.watchers[0].ouvinte('change', 'T-001.json');
    await c.disparar();
    assert.equal(erros.length, 1);
    o.parar(); o.parar();
  } finally { c.fim(); }
});

test('sem pasta tasks ainda: iniciar nao lanca e fica sem observar', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'obs-vazio-'));
  try {
    const dirHarness = join(raiz, '.harness'); mkdirSync(dirHarness);
    const o = criarObservadorTarefas({ tarefas: { ler: async () => {} }, dirHarness, watch: () => { const e = new Error('x'); e.code = 'ENOENT'; throw e; } });
    assert.doesNotThrow(() => o.iniciar());
    assert.equal(o.ativo(), false);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});
