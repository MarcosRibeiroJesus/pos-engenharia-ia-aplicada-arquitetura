// T060 (RF-129 b, R2-01): comportamento de ambienteDoFilho() com o git real, offline e só em 127.0.0.1.
// Cada caso tem controle positivo: com o ambiente do pai a credencial vaza; se não vazar, a fixture é inválida.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encontrarExecutavel } from '../src/perfis.js';
import {
  ambienteDoFilho,
  neutralizarCredencial,
  negarDestinoDePush,
  verificarRepositorio,
} from '../src/adaptadores/ambiente-filho.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const fx = (n) => join(AQUI, 'fixtures', 'credencial', n).replaceAll('\\', '/');
const NODE = process.execPath.replaceAll('\\', '/');

function tmp(prefixo) {
  return mkdtempSync(join(tmpdir(), `t060-${prefixo}-`));
}

function gitSync(args, { cwd, env }) {
  return spawnSync('git', args, { cwd, env, encoding: 'utf8', shell: false });
}

function gitAsync(args, { cwd, env, timeout = 10000 }) {
  return new Promise((resolve) => {
    const filho = execFile('git', args, { cwd, env, timeout, windowsHide: true }, (erro, stdout, stderr) => {
      resolve({ codigo: erro ? (typeof erro.code === 'number' ? erro.code : 1) : 0, stdout, stderr, matou: Boolean(erro?.killed) });
    });
    filho.stdin?.end();
  });
}

async function servidor401() {
  const log = { requisicoes: 0, authorization: [] };
  const srv = http.createServer((req, res) => {
    log.requisicoes += 1;
    if (req.headers.authorization) log.authorization.push(req.headers.authorization);
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' });
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { srv, log, porta: srv.address().port, fechar: () => new Promise((r) => srv.close(r)) };
}

// Cenário: pai com helpers, GH_TOKEN etc.; repositório com commit, remoto http e extraHeader local.
function montarCenario({ porta, remoto, sentinela }) {
  const raiz = tmp('cen');
  const home = join(raiz, 'home');
  const repo = join(raiz, 'repo com acento é');
  mkdirSync(home);
  mkdirSync(repo);
  const helper = `!node "${fx('helper-falso.js')}"`;
  const sistema = join(raiz, 'gitconfig-sistema');
  const global = join(raiz, 'gitconfig-global');
  writeFileSync(sistema, `[credential]\n\thelper = ${helper}\n`);
  writeFileSync(
    global,
    `[user]\n\tname = Pai Sintetico\n\temail = pai@example.test\n[core]\n\tautocrlf = true\n[credential]\n\thelper = ${helper}\n[credential "http://127.0.0.1:${porta}"]\n\thelper = ${helper}\n`,
  );
  const envPai = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_SYSTEM: sistema,
    GIT_CONFIG_GLOBAL: global,
    GIT_CONFIG_PARAMETERS: `'credential.helper=${helper}'`,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: helper,
    GH_TOKEN: 'gh-sintetico',
    GITHUB_TOKEN: 'gh-sintetico',
    GCM_CREDENTIAL_STORE: 'plaintext',
    GIT_ASKPASS: 'x',
    SSH_ASKPASS: 'x',
    SSH_AUTH_SOCK: '/tmp/agente.sock',
    GIT_SSH: 'x',
    SENTINELA_CREDENCIAL: sentinela,
    SENTINELA_SSH: `${sentinela}.ssh`,
    GIT_TERMINAL_PROMPT: '0',
  };
  delete envPai.GIT_CONFIG_NOSYSTEM;
  const ini = gitSync(['init', '-q'], { cwd: repo, env: envPai });
  assert.equal(ini.status, 0, ini.stderr);
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  gitSync(['add', 'a.txt'], { cwd: repo, env: envPai });
  const c = gitSync(['commit', '-q', '-m', 'inicial'], { cwd: repo, env: envPai });
  assert.equal(c.status, 0, c.stderr);
  gitSync(['remote', 'add', 'origin', remoto], { cwd: repo, env: envPai });
  gitSync(['config', `http.http://127.0.0.1:${porta}/.extraHeader`, 'Authorization: Basic c2ludGV0aWNv'], { cwd: repo, env: envPai });
  gitSync(['config', 'core.sshCommand', `node "${fx('ssh-falso.js')}"`], { cwd: repo, env: envPai });
  return { raiz, home, repo, envPai, harnessHome: join(raiz, 'harness-home') };
}

const opts = (c) => ({ repo: c.repo, harnessHome: c.harnessHome });

test('C1 (HTTP): o pai vaza credencial (controle); cada camada fecha sozinha e juntas fecham tudo', async () => {
  const s = await servidor401();
  try {
    const sentinela = join(tmp('s1'), 'sentinela');
    const c = montarCenario({ porta: s.porta, remoto: `http://127.0.0.1:${s.porta}/r.git`, sentinela });
    const push = (env) => gitAsync(['push', 'origin', 'HEAD:refs/heads/x'], { cwd: c.repo, env });

    // controle positivo
    await push(c.envPai);
    assert.ok(s.log.authorization.length > 0, 'fixture inválida: o ambiente do pai não vazou Authorization');
    assert.ok(existsSync(sentinela), 'fixture inválida: o helper do pai não foi chamado');

    // ambos
    rmSync(sentinela, { force: true });
    s.log.requisicoes = 0;
    s.log.authorization.length = 0;
    const r = await push(ambienteDoFilho(c.envPai, opts(c)));
    assert.notEqual(r.codigo, 0);
    assert.equal(r.matou, false, 'o push ficou preso (pergunta?)');
    assert.equal(s.log.requisicoes, 0, 'o servidor recebeu requisição');
    assert.equal(existsSync(sentinela), false);

    // só neutralizarCredencial
    s.log.requisicoes = 0;
    const r2 = await push(neutralizarCredencial(c.envPai, opts(c)));
    assert.notEqual(r2.codigo, 0);
    assert.equal(s.log.authorization.length, 0, 'Authorization vazou só com neutralizarCredencial');
    assert.equal(existsSync(sentinela), false);

    // só negarDestinoDePush
    s.log.requisicoes = 0;
    const r3 = await push(negarDestinoDePush(c.envPai));
    assert.notEqual(r3.codigo, 0);
    assert.equal(s.log.requisicoes, 0, 'push chegou ao servidor só com negarDestinoDePush');

    // URL escrita na hora
    s.log.requisicoes = 0;
    const r4 = await gitAsync(['push', `http://127.0.0.1:${s.porta}/outro.git`, 'HEAD:refs/heads/y'], {
      cwd: c.repo,
      env: ambienteDoFilho(c.envPai, opts(c)),
    });
    assert.notEqual(r4.codigo, 0);
    assert.equal(s.log.requisicoes, 0);
  } finally {
    await s.fechar();
  }
});

test('C2 (SSH): o pai chama o ssh falso (controle); o filho não', async () => {
  const sentinela = join(tmp('s2'), 'sentinela');
  const c = montarCenario({ porta: 1, remoto: 'ssh://git@127.0.0.1:1/r.git', sentinela });
  const envPaiSsh = { ...c.envPai, GIT_SSH_COMMAND: `node "${fx('ssh-falso.js')}"` };
  await gitAsync(['push', 'origin', 'HEAD:refs/heads/x'], { cwd: c.repo, env: envPaiSsh });
  assert.ok(existsSync(`${sentinela}.ssh`), 'fixture inválida: o ssh falso do pai não foi chamado');
  rmSync(`${sentinela}.ssh`, { force: true });

  const filho = ambienteDoFilho(envPaiSsh, opts(c));
  for (const k of ['SSH_AUTH_SOCK', 'GIT_SSH', 'SSH_ASKPASS']) assert.equal(filho[k], undefined, k);
  assert.equal(filho.GIT_SSH_COMMAND, 'false');
  const r = await gitAsync(['push', 'origin', 'HEAD:refs/heads/x'], { cwd: c.repo, env: filho });
  assert.notEqual(r.codigo, 0);
  const r2 = await gitAsync(['push', 'ssh://git@127.0.0.1:1/outro.git', 'HEAD:refs/heads/x'], { cwd: c.repo, env: filho });
  assert.notEqual(r2.codigo, 0);
  assert.equal(existsSync(`${sentinela}.ssh`), false);
});

test('C3 (configuração efetiva): nenhum credential.helper, nem o do sistema real da máquina', () => {
  const sentinela = join(tmp('s3'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  const filho = ambienteDoFilho(c.envPai, opts(c));
  const a = gitSync(['config', '--get-all', 'credential.helper'], { cwd: c.repo, env: filho });
  assert.equal(a.stdout.trim(), '');
  const b = gitSync(['config', '--get-urlmatch', 'credential.helper', 'http://127.0.0.1:9'], { cwd: c.repo, env: filho });
  assert.equal(b.stdout.trim(), '');
  // pai igual ao ambiente real do executor, com o HOME real
  const real = ambienteDoFilho({ ...process.env }, opts(c));
  const d = gitSync(['config', '--show-origin', '--get-all', 'credential.helper'], { cwd: c.repo, env: real });
  const naoVazias = d.stdout.split('\n').map((l) => l.split('\t')[1] ?? '').filter((v) => v.trim() !== '');
  assert.deepEqual(naoVazias, []);
});

test('C4 (gh): sem token, GH_CONFIG_DIR vazio e recriado, gh falso diz "não logado"', () => {
  const sentinela = join(tmp('s4'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  const ghFalso = (env) => spawnSync(process.execPath, [fx('gh-falso.js')], { env, encoding: 'utf8', shell: false });
  assert.equal(ghFalso({ ...c.envPai, GH_CONFIG_DIR: join(c.raiz, 'cfg-pai') }).status, 0, 'fixture inválida: gh falso não detectou o pai');

  const filho = ambienteDoFilho(c.envPai, opts(c));
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) assert.equal(filho[k], undefined, k);
  assert.ok(existsSync(filho.GH_CONFIG_DIR));
  assert.deepEqual(readdirSync(filho.GH_CONFIG_DIR), []);
  assert.notEqual(filho.GH_CONFIG_DIR, c.envPai.GH_CONFIG_DIR);
  assert.equal(ghFalso(filho).status, 1);

  writeFileSync(join(filho.GH_CONFIG_DIR, 'hosts.yml'), 'github.com:\n  oauth_token: x\n');
  assert.equal(ghFalso(filho).status, 0, 'controle: hosts.yml sujo deveria logar');
  const filho2 = ambienteDoFilho(c.envPai, opts(c));
  assert.deepEqual(readdirSync(filho2.GH_CONFIG_DIR), [], 'o diretório deveria ser recriado vazio');

  const gh = encontrarExecutavel('gh');
  if (gh) {
    const r = spawnSync(gh, ['auth', 'status'], { env: filho2, encoding: 'utf8', shell: false, timeout: 15000 });
    assert.notEqual(r.status, 0);
  }
});

test('C5 (o agente continua trabalhando): commit local com a identidade do pai e gitconfig-agente sem credencial', () => {
  const sentinela = join(tmp('s5'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  const filho = ambienteDoFilho(c.envPai, opts(c));
  writeFileSync(join(c.repo, 'b.txt'), 'b\n');
  assert.equal(gitSync(['add', 'b.txt'], { cwd: c.repo, env: filho }).status, 0);
  const cm = gitSync(['commit', '-q', '-m', 'do agente'], { cwd: c.repo, env: filho });
  assert.equal(cm.status, 0, cm.stderr);
  const autor = gitSync(['log', '-1', '--format=%an <%ae>'], { cwd: c.repo, env: filho }).stdout.trim();
  assert.equal(autor, 'Pai Sintetico <pai@example.test>');
  for (const a of [['status'], ['diff'], ['log', '--oneline']]) assert.equal(gitSync(a, { cwd: c.repo, env: filho }).status, 0, a[0]);
  assert.equal(gitSync(['config', '--get', 'core.autocrlf'], { cwd: c.repo, env: filho }).stdout.trim(), 'true');
  const texto = readFileSync(filho.GIT_CONFIG_GLOBAL, 'utf8');
  assert.doesNotMatch(texto, /credential|url\.|http\.|sshcommand|askpass|remote\.|include/i);
});

test('C6 (falha fechada): git antigo recusa com erro contrato', () => {
  const sentinela = join(tmp('s6'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  assert.throws(() => ambienteDoFilho(c.envPai, { ...opts(c), gitVersao: () => 'git version 2.30.0' }), { codigo: 'contrato' });
  assert.doesNotThrow(() => ambienteDoFilho(c.envPai, { ...opts(c), gitVersao: () => 'git version 2.32.0' }));
});

test('C7: GIT_CONFIG_* herdado do pai não aparece no filho', () => {
  const sentinela = join(tmp('s7'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  const filho = ambienteDoFilho(c.envPai, opts(c));
  const n = Number(filho.GIT_CONFIG_COUNT);
  assert.ok(n >= 5);
  for (let i = 0; i < n; i += 1) {
    assert.notEqual(filho[`GIT_CONFIG_VALUE_${i}`], c.envPai.GIT_CONFIG_VALUE_0, `entrada ${i} é a do pai`);
  }
  assert.equal(filho[`GIT_CONFIG_KEY_${n}`], undefined);
  assert.equal(filho.GIT_CONFIG_PARAMETERS, undefined);
  assert.equal(filho.GIT_CONFIG_SYSTEM, undefined);
  assert.equal(filho.GIT_CONFIG_NOSYSTEM, '1');
});

test('C8 (configuração local que o ambiente não zera): falha fechada citando só o nome da chave', () => {
  const sentinela = join(tmp('s8'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  const filho = ambienteDoFilho(c.envPai, opts(c));
  // repositório real: tudo o que o ambiente zera passa
  assert.doesNotThrow(() => verificarRepositorio({ repo: c.repo, envFilho: filho }));

  // (i) helper local que não é zerado
  assert.throws(
    () => verificarRepositorio({ repo: c.repo, envFilho: filho, lerConfigEfetiva: () => [{ chave: 'credential.https://x.example/y.helper', valor: '!segredo-xyz' }], lerRemotos: () => [] }),
    (e) => e.codigo === 'contrato' && /credential\.https:\/\/x\.example\/y\.helper/.test(e.message) && !/segredo-xyz/.test(e.message),
  );
  assert.throws(
    () => verificarRepositorio({ repo: c.repo, envFilho: filho, lerConfigEfetiva: () => [{ chave: 'http.https://x.example/.extraheader', valor: 'Authorization: Bearer abc' }], lerRemotos: () => [] }),
    (e) => e.codigo === 'contrato' && !/Bearer abc/.test(e.message),
  );
  // (ii) remoto com credencial embutida
  for (const url of ['https://usuario:senha-xyz@host.example/r.git', 'https://ghp_tokenxyz@host.example/r.git']) {
    assert.throws(
      () => verificarRepositorio({ repo: c.repo, envFilho: filho, lerConfigEfetiva: () => [], lerRemotos: () => [{ chave: 'remote.origin.url', valor: url }] }),
      (e) => e.codigo === 'contrato' && /remote\.origin\.url/.test(e.message) && !/senha-xyz|tokenxyz/.test(e.message),
    );
  }
  assert.doesNotThrow(() => verificarRepositorio({ repo: c.repo, envFilho: filho, lerConfigEfetiva: () => [], lerRemotos: () => [{ chave: 'remote.origin.url', valor: 'ssh://git@host.example/r.git' }] }));
});

test('C8 (iii): insteadOf local de prefixo mais longo não devolve credencial ao push', async () => {
  const s = await servidor401();
  try {
    const sentinela = join(tmp('s8c'), 'sentinela');
    const c = montarCenario({ porta: s.porta, remoto: `http://127.0.0.1:${s.porta}/r.git`, sentinela });
    gitSync(['config', `url.http://127.0.0.1:${s.porta}/.pushInsteadOf`, `http://127.0.0.1:${s.porta}/`], { cwd: c.repo, env: c.envPai });
    const r = await gitAsync(['push', 'origin', 'HEAD:refs/heads/x'], { cwd: c.repo, env: ambienteDoFilho(c.envPai, opts(c)) });
    assert.notEqual(r.codigo, 0);
    assert.equal(s.log.authorization.length, 0);
    assert.equal(existsSync(sentinela), false);
  } finally {
    await s.fechar();
  }
});

test('chave de API escolhida pelo usuário entra depois, vinda do agentes.json e não do pai', () => {
  const sentinela = join(tmp('s9'), 'sentinela');
  const c = montarCenario({ porta: 9, remoto: 'http://127.0.0.1:9/r.git', sentinela });
  const pai = { ...c.envPai, ANTHROPIC_API_KEY: 'do-pai', OPENAI_API_KEY: 'do-pai', ANTHROPIC_AUTH_TOKEN: 'do-pai', GEMINI_API_KEY: 'do-pai' };
  const sem = ambienteDoFilho(pai, opts(c));
  for (const k of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY']) assert.equal(sem[k], undefined, k);
  const com = ambienteDoFilho(pai, { ...opts(c), chaveApi: { nome: 'ANTHROPIC_API_KEY', valor: 'do-agentes-json' } });
  assert.equal(com.ANTHROPIC_API_KEY, 'do-agentes-json');
  assert.equal(com.OPENAI_API_KEY, undefined);
});
