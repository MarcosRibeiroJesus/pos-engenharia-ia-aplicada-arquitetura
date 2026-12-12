import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarStore } from '../src/harness-store/index.js';
import { criarAuditoria } from '../src/auditoria.js';
import { criarPlano } from '../src/plano.js';
import { criarTarefas } from '../src/tarefas.js';
import { criarExecutor, ErroExecutor, gitPadrao } from '../src/executor.js';
import { montarArgvClaude } from '../src/adaptadores/claude-code.js';

const REV = { data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };
const PAR = { agente: 'claude-code', modelo: 'sonnet' };
const BASE = { id: 'T-001', titulo: 'Primeira', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }], responsavel: null };

const g = (cwd, ...args) => execFileSync('git', args, { cwd, shell: false, encoding: 'utf8' });

async function cenario(opcoes = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'exec-'));
  const repo = join(raiz, 'repo');
  const home = join(raiz, 'home');
  mkdirSync(repo, { recursive: true });
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, 'config', 'core.autocrlf', 'false'); g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'user.email', 't@t');
  mkdirSync(join(repo, '.harness', 'tasks'), { recursive: true });
  writeFileSync(join(repo, '.harness', 'config.json'), '{}\n');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'base');
  const dirHarness = join(raiz, 'plano-controle', '.harness');
  const auditoria = criarAuditoria({ dirHarness });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  const plano = criarPlano({ store });
  await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
  await plano.aprovar({ confirmar: true });
  const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal: () => true });
  await tarefas.criar(BASE);
  const esperas = [];
  const chamadasGit = [];
  const gitHarness = (args, o) => { chamadasGit.push(args); return gitPadrao(args, o); };
  const pedidos = [];
  const respostas = [...(opcoes.respostas ?? [{ codigo: 0 }])];
  const rodarAgente = opcoes.rodarAgente ?? (async ({ pedido }) => { pedidos.push(pedido); const r = respostas.shift() ?? { codigo: 0 }; if (r.efeito) r.efeito(pedido.cwd); return r; });
  const adaptador = { classificar: (r) => ({ categoria: r.categoria ?? (r.codigo === 0 ? 'ok' : 'desconhecido') }), parar: async () => {} };
  const executor = criarExecutor({
    projetoId: 'p1', repo, harnessHome: home, tarefas, auditoria, gitHarness, rodarAgente,
    adaptadores: { 'claude-code': adaptador }, esperar: async (ms) => { esperas.push(ms); },
  });
  return { raiz, repo, home, auditoria, tarefas, executor, esperas, chamadasGit, pedidos, fim: () => rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}
const eventos = async (c) => (await c.auditoria.ler()).eventos;

test('a tarefa roda no worktree harness/<tarefa> sob HARNESS_HOME e fica em_andamento', async () => {
  const c = await cenario();
  try {
    const r = await c.executor.executar('T-001', { responsavel: PAR, prompt: 'faça' });
    const wt = join(c.home, 'projetos', 'p1', 'worktrees', 'T-001');
    assert.equal(r.categoria, 'ok');
    assert.equal(r.worktree, wt);
    assert.equal(g(wt, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'harness/T-001');
    assert.equal(c.pedidos[0].cwd, wt);
    assert.equal(c.pedidos[0].repo, wt);
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_andamento');
  } finally { c.fim(); }
});

test('dois agentes no mesmo projeto nao coexistem', async () => {
  let liberar;
  const c = await cenario({ rodarAgente: () => new Promise((res) => { liberar = () => res({ codigo: 0 }); }) });
  try {
    const p1 = c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    await new Promise((r) => setTimeout(r, 200));
    await assert.rejects(c.executor.executar('T-002', { responsavel: PAR, prompt: 'x' }), (e) => e instanceof ErroExecutor && e.codigo === 'agente_ocupado');
    liberar();
    await p1;
    // liberado depois do fim
    assert.equal(c.executor.ocupado(), false);
  } finally { c.fim(); }
});

test('edicao de .harness/ pelo agente e descartada e auditada (edicao_fora_da_api)', async () => {
  const efeito = (cwd) => {
    writeFileSync(join(cwd, '.harness', 'config.json'), '{"x":1}\n');
    mkdirSync(join(cwd, '.harness', 'tasks'), { recursive: true });
    writeFileSync(join(cwd, '.harness', 'tasks', 'T-009.json'), '{}\n');
    writeFileSync(join(cwd, 'a.txt'), 'mudou\n');
  };
  const c = await cenario({ respostas: [{ codigo: 0, efeito }] });
  try {
    const r = await c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    const wt = r.worktree;
    assert.equal(readFileSync(join(wt, '.harness', 'config.json'), 'utf8'), '{}\n');
    assert.equal(existsSync(join(wt, '.harness', 'tasks', 'T-009.json')), false);
    assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'mudou\n');
    assert.deepEqual([...r.descartados].sort(), ['.harness/config.json', '.harness/tasks/T-009.json']);
    const ev = (await eventos(c)).filter((e) => e.tipo === 'edicao_fora_da_api');
    assert.deepEqual(ev.map((e) => e.arquivo).sort(), ['.harness/config.json', '.harness/tasks/T-009.json']);
  } finally { c.fim(); }
});

test('transitorio retenta 2 vezes com recuo crescente e depois entrega', async () => {
  const c = await cenario({ respostas: [{ categoria: 'transitorio' }, { categoria: 'transitorio' }, { categoria: 'transitorio' }] });
  try {
    const r = await c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    assert.equal(c.pedidos.length, 3);
    assert.equal(r.categoria, 'transitorio');
    assert.equal(r.tentativas, 3);
    assert.equal(c.esperas.length, 2);
    assert.ok(c.esperas[1] > c.esperas[0]);
  } finally { c.fim(); }
});

test('transitorio que passa na retentativa termina ok; desconhecido nao e repetido', async () => {
  const c = await cenario({ respostas: [{ categoria: 'transitorio' }, { codigo: 0 }] });
  try {
    const r = await c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    assert.equal(r.categoria, 'ok'); assert.equal(c.pedidos.length, 2);
  } finally { c.fim(); }
  const d = await cenario({ respostas: [{ codigo: 1 }] });
  try {
    const r = await d.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    assert.equal(r.categoria, 'desconhecido'); assert.equal(d.pedidos.length, 1); assert.equal(d.esperas.length, 0);
  } finally { d.fim(); }
});

test('cota_esgotada e auth voltam sem retentar (a troca e da maquina de troca)', async () => {
  const c = await cenario({ respostas: [{ categoria: 'cota_esgotada' }] });
  try {
    const r = await c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    assert.equal(r.categoria, 'cota_esgotada'); assert.equal(c.pedidos.length, 1);
  } finally { c.fim(); }
});

test('o executor nunca faz push, remote, merge nem gh; permissoes do agente nao cobrem push/remote/gh', async () => {
  const c = await cenario();
  try {
    await c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    for (const argv of c.chamadasGit) {
      for (const proibido of ['push', 'remote', 'merge', 'gh']) assert.ok(!argv.includes(proibido), `argv com ${proibido}: ${argv.join(' ')}`);
    }
  } finally { c.fim(); }
  const argv = montarArgvClaude({ prompt: 'x', perfil: 'restrito', comandosTeste: ['npm test'] });
  const permitidas = argv[argv.indexOf('--allowedTools') + 1].split(',');
  for (const p of permitidas) assert.ok(!/push|remote|\bgh\b/.test(p), `permissao cobre ${p}`);
  const negadas = argv[argv.indexOf('--disallowedTools') + 1];
  assert.match(negadas, /git push/);
});

test('erro de caminho longo no Windows sugere core.longpaths', async () => {
  const c = await cenario();
  const falho = criarExecutor({
    projetoId: 'p1', repo: c.repo, harnessHome: c.home, tarefas: c.tarefas, auditoria: c.auditoria,
    gitHarness: async (args) => { if (args[0] === 'worktree') { const e = new Error('falhou'); e.stderr = 'error: unable to create file: Filename too long'; throw e; } return { stdout: '' }; },
    rodarAgente: async () => ({ codigo: 0 }), adaptadores: { 'claude-code': { classificar: () => ({ categoria: 'ok' }) } },
  });
  try {
    await assert.rejects(falho.executar('T-001', { responsavel: PAR, prompt: 'x' }),
      (e) => e instanceof ErroExecutor && e.codigo === 'caminho_longo' && /core\.longpaths/.test(e.message));
  } finally { c.fim(); }
});
