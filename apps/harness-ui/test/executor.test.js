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

// Limpeza do tmp no Windows: se algum processo ainda segurar a pasta (EBUSY, EPERM), retenta por alguns segundos;
// qualquer outro erro continua falhando na hora. A causa do EBUSY visto na suíte cheia está no teste
// 'dois agentes no mesmo projeto nao coexistem' (sleep fixo com o executor ainda vivo), corrigida lá.
const dormirSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function removerComRetentativa(dir, { tentativas = 40, esperaMs = 250 } = {}) {
  for (let i = 1; ; i += 1) {
    try { rmSync(dir, { recursive: true, force: true }); return; } catch (e) {
      if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(e?.code) || i >= tentativas) throw e;
      dormirSync(esperaMs);
    }
  }
}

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
  return { raiz, repo, home, auditoria, tarefas, executor, esperas, chamadasGit, pedidos, fim: () => removerComRetentativa(raiz) };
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
  let p1;
  try {
    p1 = c.executor.executar('T-001', { responsavel: PAR, prompt: 'x' });
    // Espera o agente de fato começar (criar o worktree custa mais com a suíte cheia): um sleep fixo deixava
    // `liberar` indefinido, o teste caía e o `p1` seguia vivo mexendo no tmp, o que dava o EBUSY na limpeza.
    for (let i = 0; i < 600 && !liberar; i += 1) await new Promise((r) => setTimeout(r, 25));
    assert.equal(typeof liberar, 'function', 'o agente não chegou a iniciar em 15 s');
    await assert.rejects(c.executor.executar('T-002', { responsavel: PAR, prompt: 'x' }), (e) => e instanceof ErroExecutor && e.codigo === 'agente_ocupado');
    liberar();
    await p1;
    // liberado depois do fim
    assert.equal(c.executor.ocupado(), false);
  } finally {
    liberar?.(); // se uma asserção falhou antes, solta o agente e espera o executor terminar antes de apagar o tmp
    await p1?.catch(() => {});
    c.fim();
  }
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

// ---------------------------------------------------------------------------------------------
// T074 · passo pós-conclusão (RF-130, RF-129, D-090, D-092): push do branch harness/<tarefa> e
// `gh pr create` pelo harness, no processo pai, automático e idempotente; nunca merge nem --force.
// ---------------------------------------------------------------------------------------------
import { criarIntegracao, ErroIntegracao } from '../src/integracao.js';
import { criarConclusao } from '../src/avaliacao-criterios.js';
import { ambienteDoFilho } from '../src/adaptadores/ambiente-filho.js';

const SHA = 'a'.repeat(40);
const OUTRO_SHA = 'b'.repeat(40);
const VALIDADOR = { agente: 'claude-code', modelo: 'opus' };
const URL_PR = 'https://github.com/exemplo/repo/pull/7';
// Token sintético montado em tempo de execução (nunca literal no repositório).
const TOKEN_FALSO = ['gh', 'p_', 'Z'.repeat(36)].join('');

async function cenarioIntegracao({ concluir = true, git: respostasGit = {}, gh: respostasGh = {} } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'integ-'));
  const dirHarness = join(raiz, '.harness');
  const auditoria = criarAuditoria({ dirHarness });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  const plano = criarPlano({ store });
  await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
  await plano.aprovar({ confirmar: true });
  const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal: () => true });
  await tarefas.criar(BASE);
  if (concluir) {
    await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', responsavel: PAR });
    await tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente' });
    await tarefas.transicionar('T-001', 'concluida', {
      ator: 'principal', motivo: 'ok',
      validacao: { commit: SHA, testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }], criterios: [{ id: 'c1', atendido: true, evidencia: 'teste x verde' }], validador: VALIDADOR, data: '2026-12-12T10:00:00.000Z' },
    });
  }
  const chamadasGit = [];
  const chamadasGh = [];
  const r = { tip: SHA, log: 'commit aaaa\n\n    feat: x\n\n+const a = 1;\n', push: null, ...respostasGit };
  const gitHarness = async (args, opts = {}) => {
    chamadasGit.push({ args, opts });
    if (args[0] === 'rev-parse') return { stdout: `${r.tip}\n` };
    if (args[0] === 'symbolic-ref') return { stdout: 'main\n' };
    if (args[0] === 'log') return { stdout: r.log };
    if (args[0] === 'push') { if (r.push) throw r.push; return { stdout: '' }; }
    throw new Error(`git inesperado: ${args.join(' ')}`);
  };
  const g2 = { lista: '[]', criar: null, listaErro: null, ...respostasGh };
  const gh = async (args, opts = {}) => {
    chamadasGh.push({ args, opts });
    if (args[0] === 'pr' && args[1] === 'list') { if (g2.listaErro) throw g2.listaErro; return { stdout: g2.lista }; }
    if (args[0] === 'pr' && args[1] === 'create') { if (g2.criar) throw g2.criar; return { stdout: `${URL_PR}\n` }; }
    throw new Error(`gh inesperado: ${args.join(' ')}`);
  };
  const avisos = [];
  const integracao = criarIntegracao({
    store, tarefas, plano, auditoria, repo: raiz, gitHarness, gh, remoto: 'origin', avisar: async (a) => { avisos.push(a); },
  });
  return {
    raiz, store, plano, tarefas, auditoria, integracao, chamadasGit, chamadasGh, avisos, respostas: r, respostasGh: g2,
    linhas: async () => (await auditoria.ler()).eventos.filter((e) => e.tipo === 'integracao'),
    fim: () => rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}
const argvs = (c) => [...c.chamadasGit.map((x) => x.args), ...c.chamadasGh.map((x) => x.args)];

test('T074: argv exato do push e do gh pr create; sem --force, sem merge, ambiente do pai', async () => {
  const c = await cenarioIntegracao();
  try {
    const r = await c.integracao.integrar('T-001', { origem: 'automatico' });
    assert.deepEqual(r, { passo: 'pr', resultado: 'ok', urlPr: URL_PR });
    const pushes = c.chamadasGit.filter((x) => x.args[0] === 'push');
    assert.equal(pushes.length, 1);
    assert.deepEqual(pushes[0].args, ['push', 'origin', `${SHA}:refs/heads/harness/T-001`]);
    // ambiente do pai: o harness não passa env algum (gitPadrao usa process.env), nunca o de ambienteDoFilho()
    const filho = ambienteDoFilho(process.env, { repo: c.raiz, harnessHome: c.raiz });
    for (const x of c.chamadasGit) {
      assert.equal(x.opts.env, undefined, `git ${x.args[0]} com env próprio`);
      assert.notDeepEqual(x.opts.env, filho);
    }
    const [lista, criar] = c.chamadasGh.map((x) => x.args);
    assert.deepEqual(lista, ['pr', 'list', '--head', 'harness/T-001', '--state', 'open', '--json', 'url']);
    assert.deepEqual(criar.slice(0, 6), ['pr', 'create', '--head', 'harness/T-001', '--base', 'main']);
    assert.equal(criar[6], '--title');
    assert.equal(criar[8], '--body');
    assert.match(criar[9], new RegExp(SHA));
    assert.match(criar[9], /npm test/);
    assert.match(criar[9], /c1/);
    for (const argv of argvs(c)) {
      for (const proibido of ['merge', '--force', '-f', '--force-with-lease', '--mirror', '--all', '--delete']) {
        assert.ok(!argv.includes(proibido), `argv com ${proibido}: ${argv.join(' ')}`);
      }
      assert.ok(!argv.some((a) => /^\+|refs\/heads\/(main|master)$|^:/.test(a)), `refspec proibido: ${argv.join(' ')}`);
    }
    const t = await c.tarefas.ler('T-001');
    assert.equal(t.status, 'concluida');
    assert.deepEqual(t.integracao, { push: 'ok', pr: 'ok', urlPr: URL_PR });
    const linhas = await c.linhas();
    assert.deepEqual(linhas.map((l) => [l.passo, l.resultado, l.origem, l.branch, l.commit]), [
      ['push', 'ok', 'automatico', 'harness/T-001', SHA], ['pr', 'ok', 'automatico', 'harness/T-001', SHA],
    ]);
    assert.equal(linhas[1].urlPr, URL_PR);
  } finally { c.fim(); }
});

test('T074: ao gravar concluida pelo criarConclusao, o passo dispara sozinho (sem rota de confirmação)', async () => {
  const c = await cenarioIntegracao({ concluir: false });
  try {
    await c.tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', responsavel: PAR });
    await c.tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente' });
    const gate = { avaliar: async ({ motor }) => { await motor(); return { aprovado: true, testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }] }; } };
    const avaliador = { avaliar: async () => ({ estado: 'aprovada', criterios: [{ id: 'c1', atendido: true, evidencia: 'e' }] }) };
    const conclusao = criarConclusao({ gate, avaliador, tarefas: c.tarefas, aposConcluir: ({ id }) => c.integracao.integrar(id, { origem: 'automatico' }) });
    const r = await conclusao.concluir({ id: 'T-001', comandos: ['npm test'], cwd: c.raiz, commit: SHA, validador: VALIDADOR });
    assert.equal(r.estado, 'concluida');
    assert.equal(r.integracao.resultado, 'ok');
    assert.equal(c.chamadasGit.filter((x) => x.args[0] === 'push').length, 1);
    assert.equal(c.chamadasGh.filter((x) => x.args[1] === 'create').length, 1);
  } finally { c.fim(); }
});

test('T074: tarefa que não está concluida não faz push nem abre PR', async () => {
  const c = await cenarioIntegracao({ concluir: false });
  try {
    await assert.rejects(c.integracao.integrar('T-001', { origem: 'automatico' }), (e) => e.codigo === 'transicao_invalida');
    assert.deepEqual(argvs(c), []);
  } finally { c.fim(); }
});

test('T074: falha do push mantém concluida, grava integracao falhou retentável e avisa', async () => {
  const erro = Object.assign(new Error('falhou'), { stderr: `fatal: unable to access 'https://x:${TOKEN_FALSO}@github.com/o/r.git/': 502` });
  const c = await cenarioIntegracao({ git: { push: erro } });
  try {
    const r = await c.integracao.integrar('T-001', { origem: 'automatico' });
    assert.equal(r.passo, 'push');
    assert.equal(r.resultado, 'falhou');
    assert.ok(!r.erro.includes(TOKEN_FALSO), 'erro sem credencial');
    assert.equal(c.chamadasGh.length, 0, 'sem push, sem PR');
    const t = await c.tarefas.ler('T-001');
    assert.equal(t.status, 'concluida');
    assert.deepEqual(t.integracao, { push: 'falhou', pr: null });
    const [l] = await c.linhas();
    assert.equal(l.resultado, 'falhou');
    assert.equal(l.retentavel, true);
    assert.equal(l.origem, 'automatico');
    assert.ok(!JSON.stringify(l).includes(TOKEN_FALSO));
    assert.equal(c.avisos.length, 1);
    assert.equal(c.avisos[0].passo, 'push');
    assert.equal(c.avisos[0].retentavel, true);
  } finally { c.fim(); }
});

test('T074: falha do gh mantém concluida; repetir chama só o gh, procura PR aberto antes e grava origem repetir', async () => {
  const c = await cenarioIntegracao({ gh: { criar: Object.assign(new Error('x'), { stderr: 'HTTP 502' }) } });
  try {
    const r1 = await c.integracao.integrar('T-001', { origem: 'automatico' });
    assert.deepEqual([r1.passo, r1.resultado], ['pr', 'falhou']);
    assert.equal((await c.tarefas.ler('T-001')).status, 'concluida');
    assert.deepEqual((await c.tarefas.ler('T-001')).integracao, { push: 'ok', pr: 'falhou' });
    assert.equal(c.avisos.at(-1).passo, 'pr');
    c.chamadasGit.length = 0; c.chamadasGh.length = 0; c.respostasGh.criar = null;
    const r2 = await c.integracao.integrar('T-001', { origem: 'repetir' });
    assert.deepEqual(r2, { passo: 'pr', resultado: 'ok', urlPr: URL_PR });
    assert.ok(!c.chamadasGit.some((x) => x.args[0] === 'push'), 'push já feito não se repete');
    assert.deepEqual(c.chamadasGh.map((x) => x.args[1]), ['list', 'create']);
    const linhas = await c.linhas();
    assert.deepEqual(linhas.at(-1).origem, 'repetir');
    assert.deepEqual(linhas.at(-1).passo, 'pr');
  } finally { c.fim(); }
});

test('T074: PR aberto encontrado é reaproveitado sem gh pr create (idempotência)', async () => {
  const c = await cenarioIntegracao({ gh: { lista: JSON.stringify([{ url: URL_PR }]) } });
  try {
    const r = await c.integracao.integrar('T-001', { origem: 'automatico' });
    assert.deepEqual(r, { passo: 'pr', resultado: 'ok', urlPr: URL_PR });
    assert.ok(!c.chamadasGh.some((x) => x.args[1] === 'create'));
  } finally { c.fim(); }
});

test('T074: com tudo feito devolve ja_integrada sem chamar git nem gh', async () => {
  const c = await cenarioIntegracao();
  try {
    await c.integracao.integrar('T-001', { origem: 'automatico' });
    c.chamadasGit.length = 0; c.chamadasGh.length = 0;
    const r = await c.integracao.integrar('T-001', { origem: 'repetir' });
    assert.deepEqual(r, { passo: 'nenhum', resultado: 'ja_integrada', urlPr: URL_PR });
    assert.deepEqual(argvs(c), []);
  } finally { c.fim(); }
});

test('T074: segredo no que seria publicado recusa o push e audita', async () => {
  const c = await cenarioIntegracao({ git: { log: `commit aaaa\n\n    feat: x\n\n+const token = "${TOKEN_FALSO}";\n` } });
  try {
    const r = await c.integracao.integrar('T-001', { origem: 'automatico' });
    assert.deepEqual([r.passo, r.resultado], ['push', 'falhou']);
    assert.match(r.erro, /segredo/);
    assert.ok(!r.erro.includes(TOKEN_FALSO));
    assert.ok(!c.chamadasGit.some((x) => x.args[0] === 'push'), 'push recusado');
    assert.equal(c.chamadasGh.length, 0);
    // a varredura cobre todos os commits que o push publicaria, não só o diff final
    const log = c.chamadasGit.find((x) => x.args[0] === 'log').args;
    assert.ok(log.includes('-p') && log.includes(SHA) && log.includes('--not') && log.includes('--remotes=origin'), log.join(' '));
    const [l] = await c.linhas();
    assert.deepEqual([l.passo, l.resultado, l.retentavel], ['push', 'falhou', false]);
    assert.ok(!JSON.stringify(l).includes(TOKEN_FALSO));
    assert.equal((await c.tarefas.ler('T-001')).status, 'concluida');
  } finally { c.fim(); }
});

test('T074: linha removida com segredo não bloqueia (só o que entra é publicado)', async () => {
  const c = await cenarioIntegracao({ git: { log: `commit aaaa\n\n    fix: remove\n\n-const token = "${TOKEN_FALSO}";\n+const token = process.env.X;\n` } });
  try {
    const r = await c.integracao.integrar('T-001', { origem: 'automatico' });
    assert.equal(r.resultado, 'ok');
  } finally { c.fim(); }
});

test('T074: ponta do branch diferente do commit avaliado recusa com commit_nao_validado', async () => {
  const c = await cenarioIntegracao({ git: { tip: OUTRO_SHA } });
  try {
    await assert.rejects(c.integracao.integrar('T-001', { origem: 'repetir' }),
      (e) => e.codigo === 'transicao_invalida' && e.detalhes?.includes('commit_nao_validado'));
    assert.ok(!c.chamadasGit.some((x) => x.args[0] === 'push'));
    assert.equal(c.chamadasGh.length, 0);
  } finally { c.fim(); }
});

for (const curto of ['', 'a', SHA.slice(0, 6), 'nao-hex', SHA.toUpperCase()]) {
  test(`T074: commit avaliado vazio, curto ou inválido (${JSON.stringify(curto)}) recusa com commit_nao_validado sem push`, async () => {
    // defesa em profundidade: o contrato do store recusa isso na escrita, mas a leitura não revalida;
    // simula o JSON adulterado no disco e prova que o integrar() não publica commit não avaliado.
    const c = await cenarioIntegracao();
    try {
      const arq = join(c.raiz, '.harness', 'tasks', 'T-001.json');
      const t = JSON.parse(readFileSync(arq, 'utf8'));
      t.validacao.commit = curto;
      writeFileSync(arq, JSON.stringify(t, null, 2));
      await assert.rejects(c.integracao.integrar('T-001', { origem: 'repetir' }),
        (e) => e.codigo === 'transicao_invalida' && e.detalhes?.includes('commit_nao_validado'));
      assert.ok(!c.chamadasGit.some((x) => x.args[0] === 'push'));
      assert.equal(c.chamadasGh.length, 0);
    } finally { c.fim(); }
  });
}

test('T074: plano alterado depois da aprovação recusa com sem_aprovacao/plano_alterado', async () => {
  const c = await cenarioIntegracao();
  try {
    await c.plano.gravarPlano('p alterado');
    await assert.rejects(c.integracao.integrar('T-001', { origem: 'repetir' }),
      (e) => e.codigo === 'sem_aprovacao' && e.detalhes?.includes('plano_alterado'));
    assert.deepEqual(argvs(c), []);
  } finally { c.fim(); }
});

test('T074: duas chamadas simultâneas: a segunda recebe lock_ocupado retentável', async () => {
  const c = await cenarioIntegracao();
  try {
    const [a, b] = await Promise.allSettled([
      c.integracao.integrar('T-001', { origem: 'repetir' }), c.integracao.integrar('T-001', { origem: 'repetir' }),
    ]);
    assert.equal(a.status, 'fulfilled');
    assert.equal(b.status, 'rejected');
    assert.ok(b.reason instanceof ErroIntegracao);
    assert.equal(b.reason.codigo, 'lock_ocupado');
    assert.equal(b.reason.retentavel, true);
  } finally { c.fim(); }
});

test('T074: push real para remoto local publica só harness/<tarefa> no commit avaliado', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'integ-real-'));
  try {
    const remoto = join(raiz, 'remoto.git');
    const repo = join(raiz, 'repo');
    g(raiz, 'init', '-q', '--bare', remoto);
    mkdirSync(repo);
    g(repo, 'init', '-q', '-b', 'main');
    g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'user.email', 't@t');
    writeFileSync(join(repo, 'a.txt'), 'a\n');
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'base');
    g(repo, 'remote', 'add', 'origin', remoto);
    g(repo, 'push', '-q', 'origin', 'main');
    g(repo, 'checkout', '-q', '-b', 'harness/T-001');
    writeFileSync(join(repo, 'b.txt'), 'b\n');
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'trabalho');
    const sha = g(repo, 'rev-parse', 'HEAD').trim();
    g(repo, 'checkout', '-q', 'main');
    const dirHarness = join(raiz, '.harness');
    const auditoria = criarAuditoria({ dirHarness });
    const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
    const plano = criarPlano({ store });
    await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
    await plano.aprovar({ confirmar: true });
    const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal: () => true });
    await tarefas.criar(BASE);
    await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', responsavel: PAR });
    await tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente' });
    await tarefas.transicionar('T-001', 'concluida', {
      ator: 'principal', motivo: 'ok',
      validacao: { commit: sha, testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }], criterios: [{ id: 'c1', atendido: true, evidencia: 'e' }], validador: VALIDADOR, data: '2026-12-12T10:00:00.000Z' },
    });
    const integracao = criarIntegracao({
      store, tarefas, plano, auditoria, repo, remoto: 'origin',
      gh: async (args) => (args[1] === 'list' ? { stdout: '[]' } : { stdout: `${URL_PR}\n` }),
    });
    const r = await integracao.integrar('T-001', { origem: 'automatico' });
    assert.equal(r.resultado, 'ok');
    assert.equal(g(remoto, 'rev-parse', 'refs/heads/harness/T-001').trim(), sha);
    const refs = g(remoto, 'for-each-ref', '--format=%(refname)').trim().split('\n').sort();
    assert.deepEqual(refs, ['refs/heads/harness/T-001', 'refs/heads/main']);
    assert.notEqual(g(remoto, 'rev-parse', 'refs/heads/main').trim(), sha, 'main do remoto intocado');
  } finally { rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('T074: erro de pré-condição no passo automático vira aviso e não desfaz a conclusão', async () => {
  const c = await cenarioIntegracao({ concluir: false, git: { tip: OUTRO_SHA } });
  try {
    await c.tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', responsavel: PAR });
    await c.tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente' });
    const gate = { avaliar: async ({ motor }) => { await motor(); return { aprovado: true, testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }] }; } };
    const avaliador = { avaliar: async () => ({ estado: 'aprovada', criterios: [{ id: 'c1', atendido: true, evidencia: 'e' }] }) };
    const conclusao = criarConclusao({ gate, avaliador, tarefas: c.tarefas, aposConcluir: ({ id }) => c.integracao.integrar(id, { origem: 'automatico' }) });
    const r = await conclusao.concluir({ id: 'T-001', comandos: ['npm test'], cwd: c.raiz, commit: SHA, validador: VALIDADOR });
    assert.equal(r.estado, 'concluida');
    assert.equal(r.integracao.resultado, 'falhou');
    assert.equal(r.integracao.codigo, 'transicao_invalida');
    assert.equal((await c.tarefas.ler('T-001')).status, 'concluida');
    assert.ok(!c.chamadasGit.some((x) => x.args[0] === 'push'));
  } finally { c.fim(); }
});

// ---- T081: o detector de segredos cobre tudo o que o push publicaria, inclusive o commit da troca ----
// O commit da troca de agente (T065) usa `--no-verify`; o único caminho de publicação é o passo de push
// da integração (T074). Estes cenários usam git real e um remoto local.
async function integrarHistoria081(montar) {
  const raiz = mkdtempSync(join(tmpdir(), 'integ-081-'));
  const remoto = join(raiz, 'remoto.git');
  const repo = join(raiz, 'repo');
  g(raiz, 'init', '-q', '--bare', remoto);
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, 'config', 'user.name', 't'); g(repo, 'config', 'user.email', 't@t');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'base');
  g(repo, 'remote', 'add', 'origin', remoto);
  g(repo, 'push', '-q', 'origin', 'main');
  g(repo, 'checkout', '-q', '-b', 'harness/T-001');
  montar(repo);
  const sha = g(repo, 'rev-parse', 'HEAD').trim();
  g(repo, 'checkout', '-q', 'main');
  const dirHarness = join(raiz, '.harness');
  const auditoria = criarAuditoria({ dirHarness });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  const plano = criarPlano({ store });
  await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
  await plano.aprovar({ confirmar: true });
  const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal: () => true });
  await tarefas.criar(BASE);
  await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', responsavel: PAR });
  await tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente' });
  await tarefas.transicionar('T-001', 'concluida', {
    ator: 'principal', motivo: 'ok',
    validacao: { commit: sha, testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }], criterios: [{ id: 'c1', atendido: true, evidencia: 'e' }], validador: VALIDADOR, data: '2026-12-12T10:00:00.000Z' },
  });
  const integracao = criarIntegracao({
    store, tarefas, plano, auditoria, repo, remoto: 'origin',
    gh: async (args) => (args[1] === 'list' ? { stdout: '[]' } : { stdout: `${URL_PR}\n` }),
  });
  const r = await integracao.integrar('T-001', { origem: 'automatico' });
  const refs = g(remoto, 'for-each-ref', '--format=%(refname)').trim().split('\n').sort();
  rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  return { r, refs };
}

const recusou081 = ({ r, refs }) => {
  assert.deepEqual([r.passo, r.resultado], ['push', 'falhou'], JSON.stringify(r));
  assert.match(r.erro, /segredo/);
  assert.ok(!r.erro.includes(TOKEN_FALSO));
  assert.deepEqual(refs, ['refs/heads/main'], 'nada publicado');
};

test('T081: segredo no commit --no-verify da troca, apagado depois, ainda bloqueia o push', async () => {
  recusou081(await integrarHistoria081((repo) => {
    writeFileSync(join(repo, '.env'), `TOKEN=${TOKEN_FALSO}\n`);
    g(repo, 'add', '-A', '--', '.', ':(exclude).harness');
    g(repo, 'commit', '--no-verify', '--allow-empty', '-q', '-m', 'chore(harness): T-001 trabalho parcial na troca de agente', '-m', 'Harness-Troca: X-1');
    g(repo, 'rm', '-q', '.env');
    g(repo, 'commit', '-q', '-m', 'limpa');
  }));
});

test('T081: segredo introduzido só na resolução de um merge bloqueia o push', async () => {
  recusou081(await integrarHistoria081((repo) => {
    g(repo, 'checkout', '-q', '-b', 'lado');
    writeFileSync(join(repo, 'l.txt'), 'l\n');
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'lado');
    g(repo, 'checkout', '-q', 'harness/T-001');
    writeFileSync(join(repo, 'h.txt'), 'h\n');
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'h');
    g(repo, 'merge', '-q', '--no-ff', '--no-commit', 'lado');
    writeFileSync(join(repo, 'm.txt'), `const t = "${TOKEN_FALSO}";\n`);
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '--no-verify', '-m', 'merge');
    g(repo, 'branch', '-q', '-D', 'lado');
  }));
});

test('T081: segredo dentro de arquivo binário bloqueia o push', async () => {
  recusou081(await integrarHistoria081((repo) => {
    writeFileSync(join(repo, 'chave.bin'), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`\n${TOKEN_FALSO}\n`), Buffer.from([0, 0])]));
    g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'binario');
  }));
});
