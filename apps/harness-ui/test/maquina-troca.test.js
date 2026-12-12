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
