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
import { ambienteDoFilho } from '../src/adaptadores/ambiente-filho.js';

const AQUI = dirname(fileURLToPath(import.meta.url));

const ADAPTADORES = [
  {
    id: 'claude-code',
    pastaFixtures: 'claude',
    criar: (deps) => criarAdaptadorClaude(deps),
    argvObrigatorio: { restrito: ['--strict-mcp-config', '--permission-mode', 'dontAsk', '--disallowedTools'] },
    chaveApi: 'ANTHROPIC_API_KEY',
    esperado: { ok: 'ok', cota_esgotada: 'cota_esgotada', auth: 'auth', desconhecido: 'desconhecido' },
  },
];

const fixture = (pasta, nome) => JSON.parse(readFileSync(join(AQUI, 'fixtures', 'cli', pasta, `${nome}.json`), 'utf8'));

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
    ANTHROPIC_API_KEY: 'do-pai', ANTHROPIC_AUTH_TOKEN: 'do-pai', OPENAI_API_KEY: 'do-pai',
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
      const f = fixture(a.pastaFixtures, cenario);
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
    for (const flag of a.argvObrigatorio.restrito) assert.ok(args.includes(flag), flag);
  });

  test(`[${a.id}] perfil restrito: lista de permissão sem push, remote, gh, env, ssh nem git genérico; negação traz push, remote e gh`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', comandosTeste: ['npm test'] });
    const { args } = chamadas[0];
    const permitidas = args[args.indexOf('--allowedTools') + 1].split(',');
    const negadas = args[args.indexOf('--disallowedTools') + 1].split(',');
    for (const p of permitidas) {
      assert.doesNotMatch(p, /push|remote|\bgh\b|git -c|--config-env|\benv\b|ssh/, p);
      assert.notEqual(p, 'Bash(git:*)');
      assert.notEqual(p, 'Bash');
    }
    assert.ok(permitidas.includes('Bash(git commit:*)'));
    assert.ok(permitidas.includes('Bash(npm test:*)'));
    for (const n of ['Bash(git push:*)', 'Bash(git remote:*)', 'Bash(gh:*)']) assert.ok(negadas.includes(n), n);
    assert.ok(!args.includes('--dangerously-skip-permissions'));
  });

  test(`[${a.id}] perfil amplo só quando pedido, e sem pular permissões`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', perfil: 'amplo' });
    const { args } = chamadas[0];
    assert.ok(args.includes('acceptEdits'));
    assert.ok(!args.includes('--strict-mcp-config'));
    assert.ok(!args.includes('--dangerously-skip-permissions'));
    assert.ok(!args.includes('bypassPermissions'));
    assert.deepEqual(chamadas[0].opcoes.env, ambienteDoFilho(envPai, { repo, harnessHome }), 'ambiente idêntico nos dois perfis');
  });

  test(`[${a.id}] retomar entrega o mesmo ambiente e a sessão`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.retomar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'continue', sessaoId: 'sessao-123' });
    const { args, opcoes } = chamadas[0];
    assert.equal(args[args.indexOf('--resume') + 1], 'sessao-123');
    assert.deepEqual(opcoes.env, ambienteDoFilho(envPai, { repo, harnessHome }));
  });

  test(`[${a.id}] o filho não herda chaves de API; chave escolhida vem do agentes.json`, async () => {
    const { adaptador, chamadas, repo, harnessHome, envPai } = montar(a);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x' });
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY']) assert.equal(chamadas[0].opcoes.env[k], undefined, k);
    await adaptador.iniciar({ cwd: repo, repo, harnessHome, env: envPai, prompt: 'x', chaveApi: { nome: a.chaveApi, valor: 'escolhida' } });
    assert.equal(chamadas[1].opcoes.env[a.chaveApi], 'escolhida');
    assert.equal(chamadas[1].opcoes.env.OPENAI_API_KEY, undefined);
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
