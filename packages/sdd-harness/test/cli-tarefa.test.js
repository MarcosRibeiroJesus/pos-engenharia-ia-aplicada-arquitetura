// T037: CLI de tarefa, memória e harness (RF-126, RNF-109). Offline, dados sintéticos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR_PACOTE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(DIR_PACOTE, 'bin', 'sdd-harness.js');
const UI = (m) => import(`file://${join(DIR_PACOTE, 'dist', 'harness-ui', 'src', m).replace(/\\/g, '/')}`);

const PAR = { agente: 'claude-code', modelo: 'sonnet' };
const SECOES = ['Projeto e branch', 'Tarefa', 'De', 'Para', 'Motivo', 'Feito e testado', 'Falta', 'Arquivos tocados', 'Comandos de teste e último resultado', 'Decisões aplicadas', 'Perguntas abertas', 'Data'];
const handoff = (extra = 0) => `# Handoff\n\n${SECOES.map((n) => `## ${n}\n${n === 'Motivo' ? 'redirecionamento' : 'x'}\n`).join('\n')}${'linha\n'.repeat(extra)}`;
const BASE = { titulo: 'Primeira', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }], responsavel: null };
const REV = { data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
const cli = (cwd, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', shell: false });

async function cenario() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cli-tarefa-')));
  const raiz = join(base, 'principal');
  const wt = join(base, 'wt');
  execFileSync('git', ['init', '-q', raiz], { shell: false });
  git(raiz, 'config', 'user.email', 'a@exemplo.invalid');
  git(raiz, 'config', 'user.name', 'Teste');
  writeFileSync(join(raiz, 'x.txt'), 'x');
  git(raiz, 'add', 'x.txt');
  git(raiz, 'commit', '-q', '-m', 'init');
  git(raiz, 'worktree', 'add', '-q', '-b', 'feat', wt);
  const r = cli(raiz, 'harness', 'iniciar', '--confirmar');
  assert.equal(r.status, 0, r.stderr);
  const dirHarness = join(raiz, '.harness');
  const { criarStore } = await UI('harness-store/index.js');
  const { criarPlano } = await UI('plano.js');
  const { criarTarefas } = await UI('tarefas.js');
  const store = criarStore({ dirHarness, dono: 'teste', auditar: async () => {} });
  const plano = criarPlano({ store });
  await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV);
  await plano.aprovar({ confirmar: true });
  const tarefas = criarTarefas({ store, plano, auditar: async () => {}, dirHarness, ehPrincipal: () => true });
  for (const id of ['T-001', 'T-002']) {
    await tarefas.criar({ ...BASE, id });
    await tarefas.transicionar(id, 'em_andamento', { ator: 'harness', por: 'harness', responsavel: PAR });
  }
  return { base, raiz, wt, dirHarness, tarefas, fim: () => rmSync(base, { recursive: true, force: true }) };
}

test('`tarefa <id> concluir` é recusada: a CLI nunca grava concluida', async () => {
  const c = await cenario();
  try {
    const r = cli(c.raiz, 'tarefa', 'T-001', 'concluir');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /concluir/);
    assert.match(r.stderr, /principal/i);
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_andamento');
  } finally { c.fim(); }
});

test('transição válida grava pelo store (histórico e INDEX)', async () => {
  const c = await cenario();
  try {
    const r = cli(c.raiz, 'tarefa', 'T-001', 'validar');
    assert.equal(r.status, 0, r.stderr);
    const t = await c.tarefas.ler('T-001');
    assert.equal(t.status, 'em_validacao');
    assert.equal(t.historico.at(-1).para, 'em_validacao');
    assert.match(readFileSync(join(c.dirHarness, 'tasks', 'INDEX.md'), 'utf8'), /T-001 \| Primeira \| em_validacao/);
  } finally { c.fim(); }
});

test('dentro de um worktree o plano de controle é o do checkout principal', async () => {
  const c = await cenario();
  try {
    const r = cli(c.wt, 'tarefa', 'T-001', 'validar');
    assert.equal(r.status, 0, r.stderr);
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
    assert.equal(existsSync(join(c.wt, '.harness')), false);
  } finally { c.fim(); }
});

test('handoff acima de 200 linhas é recusado e a tarefa não muda', async () => {
  const c = await cenario();
  try {
    const grande = join(c.base, 'grande.md');
    writeFileSync(grande, handoff(250));
    const r = cli(c.wt, 'tarefa', 'T-002', 'devolver', '--handoff', grande);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /200/);
    assert.equal((await c.tarefas.ler('T-002')).status, 'em_andamento');
    const ok = join(c.base, 'ok.md');
    writeFileSync(ok, handoff(0));
    const r2 = cli(c.wt, 'tarefa', 'T-002', 'devolver', '--handoff', ok);
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal((await c.tarefas.ler('T-002')).status, 'pendente');
  } finally { c.fim(); }
});

test('`memoria fato` grava fato inferido com proveniência e `harness validar` passa', async () => {
  const c = await cenario();
  try {
    const r = cli(c.wt, 'memoria', 'fato', '--slug', 'usa-esm', '--titulo', 'Usa ESM', '--tipo', 'fato',
      '--fonte', 'package.json', '--data', '2026-12-12', '--autor', 'claude-code/sonnet', '--corpo', 'O pacote é ESM.');
    assert.equal(r.status, 0, r.stderr);
    const txt = readFileSync(join(c.dirHarness, 'memory', 'usa-esm.md'), 'utf8');
    assert.match(txt, /certeza: inferido/);
    const sem = cli(c.wt, 'memoria', 'fato', '--slug', 'sem-fonte', '--titulo', 'x', '--tipo', 'fato', '--autor', 'usuario');
    assert.notEqual(sem.status, 0);
    assert.equal(cli(c.wt, 'harness', 'validar').status, 0);
  } finally { c.fim(); }
});

test('`harness iniciar` sem --confirmar é recusado', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'cli-init-')));
  try {
    execFileSync('git', ['init', '-q', base], { shell: false });
    const r = cli(base, 'harness', 'iniciar');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /confirmar/);
    assert.equal(existsSync(join(base, '.harness')), false);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
