import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarStore } from '../src/harness-store/index.js';
import { parseHandoff } from '../src/harness-store/contrato.js';
import { criarAuditoria } from '../src/auditoria.js';
import { criarEstadoLocal } from '../src/estado-projeto.js';
import { criarMaquinaTroca, PASSOS } from '../src/maquina-troca.js';
import { criarSelecaoAgente } from '../src/selecao-agente.js';
import { criarTarefas } from '../src/tarefas.js';
import { criarBarramento } from '../src/eventos.js';

const DE = { agente: 'claude-code', modelo: 'sonnet' };
const PARA = { agente: 'codex', modelo: 'gpt' };
const g = (cwd, ...a) => execFileSync('git', a, { cwd, shell: false, encoding: 'utf8' });

function cenario(opcoes = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'troca-'));
  const wt = join(raiz, 'wt');
  mkdirSync(wt, { recursive: true });
  g(wt, 'init', '-q', '-b', 'harness/T-001');
  g(wt, 'config', 'user.name', 't'); g(wt, 'config', 'user.email', 't@t'); g(wt, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(wt, 'a.txt'), 'a\n');
  g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'base');
  writeFileSync(join(wt, 'a.txt'), 'a\nb\n'); // trabalho do agente que esgotou
  const dirHarness = join(raiz, 'plano', '.harness');
  const auditoria = criarAuditoria({ dirHarness });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  const estadoLocal = criarEstadoLocal({ homeDir: join(raiz, 'home') });
  const chamadas = [];
  const queda = { apos: opcoes.quedaApos ?? null };
  const gancho = (nome, fn) => async (...args) => {
    chamadas.push(nome);
    const r = await fn?.(...args);
    return r;
  };
  const maquina = criarMaquinaTroca({
    projetoId: 'p1', store, auditoria, estadoLocal,
    escolherProximo: gancho('escolher', () => opcoes.proximo === undefined ? PARA : opcoes.proximo),
    iniciar: gancho('iniciar'),
    avisar: gancho('avisar'),
    agora: () => Date.parse('2026-12-12T10:00:00Z'),
    aposPasso: (p) => { if (queda.apos === p) { queda.apos = null; throw new Error(`queda após ${p}`); } },
    ...(opcoes.maquina ?? {}),
  });
  const pedido = { tarefaId: 'T-001', worktree: wt, branch: 'harness/T-001', de: DE, motivo: 'cota_esgotada', categoria: 'cota', versaoCli: '1.0', disponivelEm: '2026-12-12T15:00:00Z', ...(opcoes.pedido ?? {}) };
  return { raiz, wt, store, auditoria, estadoLocal, maquina, chamadas, pedido, fim: () => rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}
const commitsComTrailer = (wt) => g(wt, 'log', '--format=%B').split('\n').filter((l) => l.startsWith('Harness-Troca:')).length;

test('executa os passos na ordem, commit sem push, handoff válido', async () => {
  const c = cenario();
  try {
    assert.deepEqual(PASSOS, ['handoff', 'commit', 'marcar_indisponivel', 'iniciar_proximo', 'avisar']);
    const r = await c.maquina.trocar(c.pedido);
    assert.equal(r.resultado, 'trocado');
    assert.deepEqual(r.passos_concluidos, PASSOS);
    assert.deepEqual(c.chamadas, ['escolher', 'iniciar', 'avisar']);
    assert.equal(parseHandoff(await c.store.ler('handoff.md')).desvios.length, 0);
    assert.equal(commitsComTrailer(c.wt), 1);
    assert.equal(g(c.wt, 'status', '--porcelain').trim(), '');
    assert.equal(g(c.wt, 'remote').trim(), '');
    const est = await c.estadoLocal.carregar('p1', 'agentes-estado.json');
    assert.equal(est.indisponiveis['claude-code'].ate, '2026-12-12T15:00:00Z');
    const ev = (await c.auditoria.ler()).eventos.filter((e) => e.tipo === 'troca');
    assert.equal(ev.length, 1);
    assert.equal(ev[0].resultado, 'trocado');
    assert.match(ev[0].commit, /^[0-9a-f]{7,40}$/);
  } finally { c.fim(); }
});

for (const [i, passo] of PASSOS.slice(0, 4).entries()) {
  test(`queda após ${passo} retoma do passo seguinte sem duplicar commit nem iniciar dois agentes`, async () => {
    const c = cenario({ quedaApos: passo });
    try {
      await assert.rejects(c.maquina.trocar(c.pedido), /queda após/);
      const parcial = (await c.estadoLocal.carregar('p1', 'execucao.json')).troca;
      assert.deepEqual(parcial.passos_concluidos, PASSOS.slice(0, i + 1));
      const r = await c.maquina.retomar();
      assert.equal(r.resultado, 'trocado');
      assert.deepEqual(r.passos_concluidos, PASSOS);
      assert.equal(commitsComTrailer(c.wt), 1);
      assert.equal(c.chamadas.filter((n) => n === 'iniciar').length, 1);
      assert.equal(c.chamadas.filter((n) => n === 'avisar').length, 1);
      assert.equal((await c.auditoria.ler()).eventos.filter((e) => e.tipo === 'troca').length, 1);
      assert.equal(await c.maquina.retomar(), null);
    } finally { c.fim(); }
  });
}

test('commit existente com o trailer não se repete mesmo sem o estado salvo', async () => {
  const c = cenario({ quedaApos: 'commit' });
  try {
    await assert.rejects(c.maquina.trocar(c.pedido), /queda/);
    const e = await c.estadoLocal.carregar('p1', 'execucao.json');
    e.troca.passos_concluidos = ['handoff']; delete e.troca.commit;
    await c.estadoLocal.salvar('p1', 'execucao.json', e);
    await c.maquina.retomar();
    assert.equal(commitsComTrailer(c.wt), 1);
  } finally { c.fim(); }
});

test('handoff acima de 200 linhas é resumido antes de gravar', async () => {
  const c = cenario({ pedido: { handoff: { 'Feito e testado': Array.from({ length: 400 }, (_, i) => `- item ${i}`).join('\n') } } });
  try {
    await c.maquina.trocar(c.pedido);
    const t = await c.store.ler('handoff.md');
    assert.ok(t.split('\n').length <= 200);
    assert.equal(parseHandoff(t).desvios.length, 0);
  } finally { c.fim(); }
});

test('nenhum agente disponível: resultado parado, sem iniciar nem avisar troca', async () => {
  const c = cenario({ proximo: null });
  try {
    const r = await c.maquina.trocar(c.pedido);
    assert.equal(r.resultado, 'parado');
    assert.equal(r.para, null);
    assert.ok(!c.chamadas.includes('iniciar'));
    const ev = (await c.auditoria.ler()).eventos.find((e) => e.tipo === 'troca');
    assert.equal(ev.resultado, 'parado');
    assert.equal(ev.para, null);
  } finally { c.fim(); }
});

// ---- T066: seleção do próximo agente (RF-119, H4.c, H4.d) ----
const AGORA = Date.parse('2026-12-12T10:00:00Z');
async function cenarioSelecao({ selecionados = ['claude-code', 'codex', 'antigravity'], indisponiveis = {} } = {}) {
  const c = cenario();
  const tarefas = criarTarefas({ store: c.store, plano: { aprovacaoValida: async () => true }, agora: () => AGORA, auditar: (l) => c.auditoria.acrescentar(l), dirHarness: join(c.raiz, 'plano', '.harness'), ehPrincipal: () => true });
  await tarefas.criar({ id: 'T-001', titulo: 'x', descricao: 'd', tipo: 'codigo', requisito: 'RF-119', criterios: [{ id: 'c1', texto: 'faz' }], responsavel: null });
  await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', motivo: 'x', responsavel: DE });
  await c.estadoLocal.salvar('p1', 'agentes-estado.json', { indisponiveis });
  const sel = criarSelecaoAgente({ projetoId: 'p1', estadoLocal: c.estadoLocal, tarefas, selecionados: () => selecionados, agora: () => AGORA });
  return { ...c, tarefas, sel };
}
const futuro = '2026-12-12T15:00:00Z';
const passado = '2026-12-12T08:00:00Z';

test('seleção: segue a ordem do usuário e pula o que acabou de esgotar', async () => {
  const c = await cenarioSelecao();
  try {
    const p = await c.sel.escolherProximo({ tarefaId: 'T-001', de: DE });
    assert.equal(p.agente, 'codex');
  } finally { c.fim(); }
});

test('seleção: pula não selecionado e indisponível com prazo no futuro; prazo vencido volta a valer', async () => {
  const c = await cenarioSelecao({ selecionados: ['claude-code', 'codex', 'antigravity'], indisponiveis: { codex: { ate: futuro } } });
  try {
    assert.equal((await c.sel.escolherProximo({ tarefaId: 'T-001', de: DE })).agente, 'antigravity');
  } finally { c.fim(); }
  const d = await cenarioSelecao({ selecionados: ['claude-code', 'codex'], indisponiveis: { codex: { ate: passado } } });
  try {
    assert.equal((await d.sel.escolherProximo({ tarefaId: 'T-001', de: DE })).agente, 'codex');
  } finally { d.fim(); }
  const e = await cenarioSelecao({ selecionados: ['claude-code', 'copilot'] });
  try {
    assert.equal((await e.sel.escolherProximo({ tarefaId: 'T-001', de: DE })).agente, 'copilot');
    const f = await cenarioSelecao({ selecionados: ['claude-code', 'antigravity'] });
    try { assert.equal((await f.sel.escolherProximo({ tarefaId: 'T-001', de: DE })).agente, 'antigravity'); } finally { f.fim(); }
  } finally { e.fim(); }
});

test('seleção: nenhum disponível bloqueia a tarefa (sem_agente_disponivel) e informa quando volta', async () => {
  const c = await cenarioSelecao({ selecionados: ['claude-code', 'codex'], indisponiveis: { codex: { ate: futuro } } });
  try {
    assert.equal(await c.sel.escolherProximo({ tarefaId: 'T-001', de: DE }), null);
    const t = await c.tarefas.ler('T-001');
    assert.equal(t.status, 'bloqueada');
    assert.match(t.bloqueio.motivo, /sem_agente_disponivel/);
    assert.match(t.bloqueio.motivo, new RegExp(futuro));
    assert.equal(await c.sel.escolherProximo({ tarefaId: 'T-001', de: DE }), null); // repetir não quebra (retomada)
  } finally { c.fim(); }
});

test('seleção integrada à máquina: nenhum disponível grava resultado parado e tarefa bloqueada', async () => {
  const c = await cenarioSelecao({ selecionados: ['claude-code'] });
  try {
    const maquina = criarMaquinaTroca({ projetoId: 'p1', store: c.store, auditoria: c.auditoria, estadoLocal: c.estadoLocal, escolherProximo: c.sel.escolherProximo, agora: () => AGORA });
    const r = await maquina.trocar(c.pedido);
    assert.equal(r.resultado, 'parado');
    assert.equal((await c.tarefas.ler('T-001')).status, 'bloqueada');
  } finally { c.fim(); }
});

test('seleção: só cota esgotada dispara troca; transitório retenta; autenticação e desconhecido avisam', async () => {
  const c = await cenarioSelecao();
  try {
    assert.equal(c.sel.decidirAposFalha('cota_esgotada'), 'trocar');
    assert.equal(c.sel.decidirAposFalha('transitorio'), 'retentar');
    assert.equal(c.sel.decidirAposFalha('auth'), 'avisar');
    assert.equal(c.sel.decidirAposFalha('desconhecido'), 'avisar');
    assert.equal(c.sel.decidirAposFalha('qualquer-coisa'), 'avisar');
  } finally { c.fim(); }
});

// ---- T067: aviso de troca e redirecionamento (RF-120, RF-121, H5.c) ----
test('troca emite evento no barramento em até 5 s com anterior, próximo, tarefa e motivo', async () => {
  let relogio = Date.parse('2026-12-12T10:00:00Z');
  const eventos = criarBarramento({ agora: () => relogio });
  const recebidos = [];
  eventos.assinar((e) => recebidos.push(e));
  const c = cenario({ maquina: { eventos, agora: () => relogio } });
  try {
    const inicio = relogio;
    await c.maquina.trocar(c.pedido);
    assert.equal(recebidos.length, 1);
    const e = recebidos[0];
    assert.equal(e.tipo, 'troca');
    assert.deepEqual(e.dados.anterior, DE);
    assert.deepEqual(e.dados.proximo, PARA);
    assert.equal(e.dados.tarefa, 'T-001');
    assert.equal(e.dados.motivo, 'cota_esgotada');
    assert.ok(Date.parse(e.em) - inicio <= 5000);
  } finally { c.fim(); }
});

test('parada (nenhum agente) também emite evento, com próximo nulo', async () => {
  const eventos = criarBarramento({ agora: () => Date.parse('2026-12-12T10:00:00Z') });
  const recebidos = [];
  eventos.assinar((e) => recebidos.push(e));
  const c = cenario({ proximo: null, maquina: { eventos } });
  try {
    await c.maquina.trocar(c.pedido);
    assert.equal(recebidos.length, 1);
    assert.equal(recebidos[0].dados.proximo, null);
    assert.equal(recebidos[0].dados.tarefa, 'T-001');
  } finally { c.fim(); }
});

test('retomada após queda não emite o evento duas vezes', async () => {
  const eventos = criarBarramento({ agora: () => Date.parse('2026-12-12T10:00:00Z') });
  const recebidos = [];
  eventos.assinar((e) => recebidos.push(e));
  const c = cenario({ quedaApos: 'avisar', maquina: { eventos } });
  try {
    await assert.rejects(c.maquina.trocar(c.pedido), /queda/);
    await c.maquina.retomar();
    assert.equal(recebidos.length, 1);
  } finally { c.fim(); }
});

test('redirecionamento: chama parar() do agente atual, grava handoff e audita `redirecionamento`', async () => {
  const eventos = criarBarramento({ agora: () => Date.parse('2026-12-12T10:00:00Z') });
  const recebidos = [];
  eventos.assinar((e) => recebidos.push(e));
  const ordem = [];
  const c = cenario({ maquina: { eventos, parar: async (ctx) => { ordem.push(['parar', ctx.agente, ctx.tarefaId]); } } });
  try {
    const r = await c.maquina.redirecionar({ tarefaId: 'T-001', worktree: c.wt, branch: 'harness/T-001', de: DE, para: PARA });
    assert.deepEqual(ordem, [['parar', 'claude-code', 'T-001']]);
    assert.equal(r.resultado, 'trocado');
    assert.equal(parseHandoff(await c.store.ler('handoff.md')).desvios.length, 0);
    assert.match(await c.store.ler('handoff.md'), /redirecionamento/);
    const aud = (await c.auditoria.ler()).eventos.filter((e) => e.tipo === 'redirecionamento');
    assert.equal(aud.length, 1);
    assert.equal(aud[0].tarefa, 'T-001');
    assert.deepEqual(aud[0].para, PARA);
    assert.equal(aud[0].motivo, 'redirecionamento');
    assert.ok(c.chamadas.includes('iniciar'));
    assert.ok(!c.chamadas.includes('escolher'), 'o destino é o escolhido pelo usuário');
    assert.equal(recebidos[0].dados.motivo, 'redirecionamento');
    // o agente anterior não esgotou cota: não fica indisponível
    assert.equal((await c.estadoLocal.carregar('p1', 'agentes-estado.json'))?.indisponiveis?.['claude-code'], undefined);
  } finally { c.fim(); }
});

test('redirecionamento sem parar() injetado falha antes de qualquer efeito', async () => {
  const c = cenario();
  try {
    await assert.rejects(c.maquina.redirecionar({ tarefaId: 'T-001', worktree: c.wt, branch: 'harness/T-001', de: DE, para: PARA }), /parar/);
    assert.equal((await c.auditoria.ler()).eventos.length, 0);
  } finally { c.fim(); }
});
