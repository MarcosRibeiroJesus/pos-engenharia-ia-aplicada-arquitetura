// T060: contrato comum dos adaptadores de agente. Os adaptadores T061-T063 entram só acrescentando à lista ADAPTADORES.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERFACE, validarAdaptador, CATEGORIAS } from '../src/adaptadores/base.js';
import { criarAdaptadorClaude } from '../src/adaptadores/claude-code.js';
import { criarAdaptadorCodex } from '../src/adaptadores/codex.js';
import { criarAdaptadorAntigravity } from '../src/adaptadores/antigravity.js';
import { criarAdaptadorCopilot } from '../src/adaptadores/copilot.js';
import { ambienteDoFilho } from '../src/adaptadores/ambiente-filho.js';

const AQUI = dirname(fileURLToPath(import.meta.url));

const REGEX_PROIBIDO_PERMITIDO = /push|remote|\bgh\b|git -c|--config-env|\benv\b|ssh/;
const FLAGS_QUE_PULAM_PERMISSAO = ['--dangerously-skip-permissions', 'bypassPermissions', '--yolo', '--allow-all'];

/** Valores de uma flag variádica: tokens seguintes até a próxima flag (todas as ocorrências). */
export function valoresDe(args, flag) {
  const saida = [];
  args.forEach((a, i) => {
    if (a !== flag) return;
    for (let j = i + 1; j < args.length && !String(args[j]).startsWith('--'); j += 1) saida.push(args[j]);
  });
  return saida;
}

// Cada adaptador declara: fixtures por cenário, chave de API, e verificações de argv (restrito, amplo, retomada).
const ADAPTADORES = [
  {
    id: 'claude-code',
    pastaFixtures: 'claude',
    fixtures: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    criar: (deps) => criarAdaptadorClaude(deps),
    chaveApi: 'ANTHROPIC_API_KEY',
    esperado: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    verificarRestrito(args, { comandosTeste = [] } = {}) {
      for (const flag of ['--strict-mcp-config', '--permission-mode', 'dontAsk', '--disallowedTools']) assert.ok(args.includes(flag), flag);
      const permitidas = args[args.indexOf('--allowedTools') + 1].split(',');
      const negadas = args[args.indexOf('--disallowedTools') + 1].split(',');
      for (const p of permitidas) {
        assert.doesNotMatch(p, REGEX_PROIBIDO_PERMITIDO, p);
        assert.notEqual(p, 'Bash(git:*)');
        assert.notEqual(p, 'Bash');
      }
      assert.ok(permitidas.includes('Bash(git commit:*)'));
      for (const c of comandosTeste) assert.ok(permitidas.includes(`Bash(${c}:*)`), c);
      for (const n of ['Bash(git push:*)', 'Bash(git remote:*)', 'Bash(gh:*)']) assert.ok(negadas.includes(n), n);
    },
    verificarAmplo(args) {
      assert.ok(args.includes('acceptEdits'));
      assert.ok(!args.includes('--strict-mcp-config'));
    },
    sessaoDe: (args) => args[args.indexOf('--resume') + 1],
  },
  {
    // Fixtures do Codex são sintéticas (CLI não instalado, T011); flags de permissão são hipótese (nao_verificado).
    id: 'codex',
    pastaFixtures: 'codex',
    fixtures: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    criar: (deps) => criarAdaptadorCodex(deps),
    chaveApi: 'OPENAI_API_KEY',
    esperado: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    verificarRestrito(args, { comandosTeste = [] } = {}) {
      assert.equal(args[0], 'exec');
      assert.ok(args.includes('--json'));
      assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write');
      assert.ok(!args.includes('danger-full-access'));
      assert.ok(!args.includes('--full-auto'));
      assert.ok(!args.some((x) => /^(--dangerously-bypass|--yolo)/.test(x)));
    },
    verificarAmplo(args) {
      assert.equal(args[args.indexOf('--sandbox') + 1], 'danger-full-access');
    },
    sessaoDe: (args) => (args[0] === 'exec' && args[1] === 'resume' ? args[args.indexOf('sessao-123')] : undefined),
  },
  {
    // Antigravity: conta não elegível na T011. Só `auth` é real; ok, desconhecido e flags de permissão são hipótese (sem_flag).
    id: 'antigravity',
    pastaFixtures: 'agy',
    fixtures: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth_modo_plan', desconhecido: 'desconhecido' },
    criar: (deps) => criarAdaptadorAntigravity(deps),
    chaveApi: 'GEMINI_API_KEY',
    esperado: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    verificarRestrito(args) {
      assert.equal(args[0], '--print');
      assert.equal(args[args.indexOf('--mode') + 1], 'plan');
      assert.ok(args.includes('--sandbox'));
      assert.ok(args.includes('--print-timeout'));
      assert.ok(!args.includes('accept-edits'));
      assert.ok(!args.includes('auto'));
    },
    verificarAmplo(args) {
      assert.equal(args[args.indexOf('--mode') + 1], 'accept-edits');
      assert.ok(!args.includes('--sandbox'));
    },
    sessaoDe: (args) => args[args.indexOf('--conversation') + 1],
  },
  {
    // Copilot: ok é gravação REAL (1.0.116); cota, auth e desconhecido são sintéticos. Retomada (--resume=<id>) só pelo --help.
    id: 'copilot',
    pastaFixtures: 'copilot',
    fixtures: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    criar: (deps) => criarAdaptadorCopilot(deps),
    chaveApi: 'GITHUB_COPILOT_API_KEY',
    esperado: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
    verificarRestrito(args, { comandosTeste = [] } = {}) {
      assert.equal(args[0], '-p');
      for (const flag of ['--no-ask-user', '--disable-builtin-mcps', '--allow-tool', '--deny-tool']) assert.ok(args.includes(flag), flag);
      assert.ok(!args.includes('--allow-all-tools'));
      const permitidas = valoresDe(args, '--allow-tool');
      const negadas = valoresDe(args, '--deny-tool');
      for (const p of permitidas) {
        assert.doesNotMatch(p, REGEX_PROIBIDO_PERMITIDO, p);
        assert.notEqual(p, 'shell(git)');
        assert.notEqual(p, 'shell');
      }
      assert.ok(permitidas.includes('shell(git commit)'));
      for (const c of comandosTeste) assert.ok(permitidas.includes(`shell(${c})`), c);
      for (const n of ['shell(git push)', 'shell(git remote)', 'shell(gh)', 'shell(env)', 'shell(ssh)']) assert.ok(negadas.includes(n), n);
    },
    verificarAmplo(args) {
      assert.ok(args.includes('--allow-all-tools'));
      for (const n of ['shell(git push)', 'shell(git remote)', 'shell(gh)']) assert.ok(valoresDe(args, '--deny-tool').includes(n), n);
    },
    sessaoDe: (args) => args.find((x) => x.startsWith('--resume='))?.slice('--resume='.length),
  },
];

const fixture = (a, cenario) => JSON.parse(readFileSync(join(AQUI, 'fixtures', 'cli', a.pastaFixtures, `${a.fixtures[cenario]}.json`), 'utf8'));

function filhoFalso() {
  const f = new EventEmitter();
  f.kill = () => true;
  f.stdout = new EventEmitter();
  f.stderr = new EventEmitter();
  f.pid = 1234;
  return f;
}

function repoTemporario() {
  const raiz = mkdtempSync(join(tmpdir(), 't060-contrato-'));
  const repo = join(raiz, 'repo');
  execFileSync('git', ['init', '-q', repo], { shell: false });
  writeFileSync(join(repo, 'a.txt'), 'a');
  return { repo, harnessHome: join(raiz, 'home') };
}

function montar(a, extra = {}) {
  const chamadas = [];
  const { repo, harnessHome } = repoTemporario();
  const envPai = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    GH_TOKEN: 'x', GITHUB_TOKEN: 'x', GCM_X: '1', SSH_AUTH_SOCK: '/s',
    ANTHROPIC_API_KEY: 'do-pai', ANTHROPIC_AUTH_TOKEN: 'do-pai', OPENAI_API_KEY: 'do-pai', GEMINI_API_KEY: 'do-pai', GOOGLE_API_KEY: 'do-pai',
  };
  const adaptador = a.criar({
    spawn: (comando, args, opcoes) => { chamadas.push({ comando, args, opcoes }); return filhoFalso(); },
    resolver: () => ({ ok: true, comando: 'agente-falso', args: [], shell: false }),
    ...extra,
  });
  return { adaptador, chamadas, repo, harnessHome, envPai };
}

for (const a of ADAPTADORES) {
  test(`[${a.id}] implementa a interface completa`, () => {
    const { adaptador } = montar(a);
    assert.deepEqual(validarAdaptador(adaptador), []);
    for (const m of INTERFACE) assert.equal(typeof adaptador[m], 'function', m);
  });

  test(`[${a.id}] adaptador sem um dos métodos reprova o teste de conjunto`, () => {
    const { adaptador } = montar(a);
    for (const m of INTERFACE) {
      const incompleto = { ...adaptador };
      delete incompleto[m];
      assert.deepEqual(validarAdaptador(incompleto), [m]);
    }
  });

  for (const cenario of ['ok', 'cota_esgotada', 'auth', 'desconhecido']) {
    test(`[${a.id}] classifica a fixture ${cenario}`, () => {
      const { adaptador } = montar(a);
      const f = fixture(a, cenario);
      const r = adaptador.classificar({ codigo: f.codigo, stdout: f.stdout, stderr: f.stderr });
      assert.equal(r.categoria, a.esperado[cenario]);
      assert.ok(CATEGORIAS.includes(r.categoria));
    });
  }

  test(`[${a.id}] silêncio acima do timeout classifica desconhecido`, () => {
    const { adaptador } = montar(a);
    assert.equal(adaptador.classificar({ codigo: null, stdout: '', stderr: '', timeout: true }).categoria, 'desconhecido');
  });

  test(`[${a.id}] iniciar: argv sem shell, perfil restrito por padrão, ambiente exato de ambienteDoFilho`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'faça X' });
    assert.equal(chamadas.length, 1);
    const { args, opcoes } = chamadas[0];
    assert.equal(opcoes.shell, false);
    assert.equal(opcoes.stdio[0], 'ignore', 'stdin fechado (evita a espera de 3 s do claude -p)');
    assert.deepEqual(opcoes.env, ambienteDoFilho(envPai, { repo, harnessHome }));
    assert.equal(opcoes.cwd, repo);
    a.verificarRestrito(args);
  });

  test(`[${a.id}] perfil restrito: sem push, remote, gh, env, ssh nem git genérico liberados; sem flag que pula permissão`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', comandosTeste: ['npm test'] });
    const { args } = chamadas[0];
    a.verificarRestrito(args, { comandosTeste: ['npm test'] });
    for (const f of FLAGS_QUE_PULAM_PERMISSAO) assert.ok(!args.includes(f), f);
  });

  test(`[${a.id}] perfil amplo só quando pedido, e sem pular permissões`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', perfil: 'amplo' });
    const { args } = chamadas[0];
    a.verificarAmplo(args);
    for (const f of ['--dangerously-skip-permissions', 'bypassPermissions', '--yolo']) assert.ok(!args.includes(f), f);
    assert.deepEqual(chamadas[0].opcoes.env, ambienteDoFilho(envPai, { repo, harnessHome }), 'ambiente idêntico nos dois perfis');
  });

  test(`[${a.id}] retomar entrega o mesmo ambiente e a sessão`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.retomar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'continue', sessaoId: 'sessao-123' });
    const { args, opcoes } = chamadas[0];
    assert.ok(a.sessaoDe(args)?.includes('sessao-123'), 'sessão na retomada');
    assert.deepEqual(opcoes.env, ambienteDoFilho(envPai, { repo, harnessHome }));
  });

  test(`[${a.id}] o filho não herda chaves de API; chave escolhida vem do agentes.json`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x' });
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) assert.equal(chamadas[0].opcoes.env[k], undefined, k);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', chaveApi: { nome: a.chaveApi, valor: 'escolhida' } });
    assert.equal(chamadas[1].opcoes.env[a.chaveApi], 'escolhida');
    for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) if (k !== a.chaveApi) assert.equal(chamadas[1].opcoes.env[k], undefined, k);
  });

  test(`[${a.id}] git antigo: iniciar recusa com contrato e não chama o spawn`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a, { gitVersao: () => 'git version 2.30.0' });
    await assert.rejects(adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x' }), { codigo: 'contrato' });
    assert.equal(chamadas.length, 0);
  });

  test(`[${a.id}] configuração local não zerada: recusa com contrato sem o valor e sem spawn`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a, {
      lerConfigEfetiva: () => [{ chave: 'credential.helper', valor: '!segredo-xyz' }],
    });
    await assert.rejects(
      adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x' }),
      (e) => e.codigo === 'contrato' && /credential\.helper/.test(e.message) && !/segredo-xyz/.test(e.message),
    );
    assert.equal(chamadas.length, 0);
  });

  test(`[${a.id}] disponivel e versao usam o resolvedor e o executor injetados`, async () => {
    const { adaptador } = montar(a, { executar: async () => ({ stdout: '2.1.346 (Claude Code)\n' }) });
    assert.equal((await adaptador.disponivel()).disponivel, true);
    assert.equal(await adaptador.versao(), '2.1.346 (Claude Code)');
    const ausente = a.criar({ resolver: () => ({ ok: false, codigo: 'nao_encontrado' }) });
    assert.equal((await ausente.disponivel()).disponivel, false);
  });

  test(`[${a.id}] parar encerra o filho`, async () => {
    const { adaptador, repo, harnessHome, envPai } = montar(a);
    const h = await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x' });
    let morto = false;
    h.filho.kill = () => { morto = true; return true; };
    await adaptador.parar(h);
    assert.equal(morto, true);
  });
}
