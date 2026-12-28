import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConectorGitHub } from '../src/github-auth.js';
import { GerenciadorWorkspaces } from '../src/workspaces.js';
import { GerenciadorTerminais } from '../src/gerenciador.js';
import { criarServidor } from '../src/servidor.js';

function criarTempDir() {
  return mkdtempSync(join(tmpdir(), 'sdd-harness-test-'));
}

function requisicao(porta, { method = 'GET', path = '/', headers = {}, body = null } = {}) {
  return new Promise((ok, erro) => {
    const req = http.request({ host: '127.0.0.1', port: porta, method, path, headers }, (res) => {
      const pedacos = [];
      res.on('data', (c) => pedacos.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(pedacos).toString('utf8') }));
    });
    req.on('error', erro);
    if (body) req.write(body);
    req.end();
  });
}

test('ConectorGitHub: conecta via gh CLI, Device Flow e Token sem jamais expor segredo no status público', async (t) => {
  const homeDir = criarTempDir();
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));

  const chamadasFetch = [];
  const fetchFake = async (url, opts = {}) => {
    chamadasFetch.push({ url: String(url), opts });
    if (String(url).endsWith('/login/device/code')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          device_code: 'dev-code-123',
          user_code: 'ABCD-9876',
          verification_uri: 'https://github.com/login/device',
          interval: 5,
          expires_in: 900,
        }),
      };
    }
    if (String(url).endsWith('/login/oauth/access_token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'gho_device_secret_token', token_type: 'bearer' }),
      };
    }
    if (String(url).includes('/user/repos')) {
      return {
        ok: true,
        status: 200,
        json: async () => ([
          { full_name: 'alice/core-api', name: 'core-api', owner: { login: 'alice' }, private: true, description: 'API central', clone_url: 'https://github.com/alice/core-api.git', default_branch: 'main', updated_at: '2026-11-28T10:00:00Z' },
          { full_name: 'alice/web-portal', name: 'web-portal', owner: { login: 'alice' }, private: false, description: 'Portal web', clone_url: 'https://github.com/alice/web-portal.git', default_branch: 'main', updated_at: '2026-11-27T10:00:00Z' },
        ]),
      };
    }
    if (String(url).endsWith('/user')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ login: 'alice', name: 'Alice Dev', avatar_url: 'https://avatars.githubusercontent.com/u/1' }),
      };
    }
    throw new Error(`URL inesperada: ${url}`);
  };

  const gh = new ConectorGitHub({
    homeDir,
    fetchFn: fetchFake,
    execFileFn: async (cmd, args) => {
      if (cmd === 'gh' && args[0] === 'auth' && args[1] === 'token') {
        return { stdout: 'gho_cli_token_secreto\n', stderr: '' };
      }
      throw new Error('comando não mockado');
    },
  });

  // 1. Conexão via GitHub CLI (gh)
  const stGh = await gh.conectarViaGhCli();
  assert.equal(stGh.conectado, true);
  assert.equal(stGh.metodo, 'gh');
  assert.equal(stGh.usuario.login, 'alice');
  assert.ok(!JSON.stringify(stGh).includes('gho_cli_token_secreto'), 'nunca expor o token');

  // 2. Listar e filtrar repositórios
  const todos = await gh.listarRepositorios();
  assert.equal(todos.length, 2);
  const filtrados = await gh.listarRepositorios({ busca: 'portal' });
  assert.equal(filtrados.length, 1);
  assert.equal(filtrados[0].nomeCompleto, 'alice/web-portal');

  // 3. OAuth Device Flow
  const dev = await gh.iniciarDeviceFlow({ clientId: 'Iv1.testclient123' });
  assert.equal(dev.userCode, 'ABCD-9876');
  const stOauth = await gh.confirmarDeviceFlow({ clientId: 'Iv1.testclient123', deviceCode: 'dev-code-123' });
  assert.equal(stOauth.conectado, true);
  assert.equal(stOauth.metodo, 'oauth');
  assert.ok(!JSON.stringify(stOauth).includes('gho_device_secret_token'));

  // 4. Desconectar limpa credencial salva
  gh.desconectar();
  const aposLogout = await gh.obterStatus({ tentarGhAutomatico: false });
  assert.equal(aposLogout.conectado, false);
});

test('GerenciadorWorkspaces: inclui múltiplos repos com clone seguro (sem token na URL), inicializa SDD e persiste ao reiniciar', async (t) => {
  const homeDir = criarTempDir();
  t.after(() => rmSync(homeDir, { recursive: true, force: true }));

  const comandosGit = [];
  const execGitFake = async (cmd, args) => {
    comandosGit.push({ cmd, args });
    if (cmd === 'git' && args.includes('clone')) {
      const destino = args[args.length - 1];
      mkdirSync(join(destino, '.git'), { recursive: true });
    }
    return { stdout: '', stderr: '' };
  };

  const ws1 = new GerenciadorWorkspaces({ homeDir, execFileFn: execGitFake });
  const resultado = await ws1.incluirRepositorios(
    [
      { owner: 'alice', repo: 'core-api', privado: true },
      { owner: 'alice', repo: 'web-portal', privado: false },
    ],
    { token: 'ghp_super_secret_999', inicializarSdd: true },
  );

  assert.equal(resultado.repositorios.length, 2);
  assert.equal(resultado.ativoId, 'alice/core-api');

  // Verifica segurança: nenhum argumento de URL de clone contém o token em texto puro na URL
  assert.equal(comandosGit.length, 2);
  for (const c of comandosGit) {
    const urlArg = c.args.find((a) => a.startsWith('https://'));
    assert.ok(urlArg, 'deve clonar via https');
    assert.ok(!urlArg.includes('ghp_super_secret_999'), 'token nunca pode ir na URL remota gravada no .git/config');
    assert.ok(c.args.some((a) => a.includes('http.https://github.com/.extraheader=')), 'usa extraheader efêmero');
  }

  // Verifica que o bootstrap SDD criou os artefatos genéricos nos dois repositórios
  for (const r of resultado.repositorios) {
    assert.ok(existsSync(join(r.caminhoLocal, 'AGENTS.md')));
    assert.ok(existsSync(join(r.caminhoLocal, 'harness', 'estado.json')));
    assert.ok(existsSync(join(r.caminhoLocal, '.specify', 'templates', 'spec-template.md')));
    assert.ok(!readFileSync(join(r.caminhoLocal, 'AGENTS.md'), 'utf8').includes('pos-engenharia'));
  }

  // Rejeita path traversal em owner/repo
  await assert.rejects(() => ws1.incluirRepositorios([{ owner: '../evil', repo: 'x' }]), /inválido/i);

  // Troca o repositório ativo e reinicia uma nova instância: deve lembrar os repos já escolhidos!
  ws1.ativar('alice/web-portal');
  const ws2 = new GerenciadorWorkspaces({ homeDir, execFileFn: execGitFake });
  const estadoRestaurado = ws2.listar();
  assert.equal(estadoRestaurado.repositorios.length, 2);
  assert.equal(estadoRestaurado.ativoId, 'alice/web-portal');
  assert.equal(estadoRestaurado.ativo.nomeCompleto, 'alice/web-portal');
});

test('Servidor HTTP integra GitHub + multi-repositórios e permite terminais PTY simultâneos nos repos autorizados', async (t) => {
  const homeDir = criarTempDir();
  const dirExterno = criarTempDir();
  t.after(() => {
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(dirExterno, { recursive: true, force: true });
  });

  const execGitFake = async (cmd, args) => {
    if (cmd === 'git' && args.includes('clone')) {
      const destino = args[args.length - 1];
      mkdirSync(join(destino, '.git'), { recursive: true });
    }
    return { stdout: '', stderr: '' };
  };
  const fetchFake = async (url) => {
    if (String(url).endsWith('/user')) {
      return { ok: true, status: 200, json: async () => ({ login: 'marcos', name: 'Marcos', avatar_url: '' }) };
    }
    if (String(url).includes('/user/repos')) {
      return {
        ok: true,
        status: 200,
        json: async () => ([
          { full_name: 'marcos/servico-pagamentos', name: 'servico-pagamentos', owner: { login: 'marcos' }, private: true },
          { full_name: 'marcos/motor-risco', name: 'motor-risco', owner: { login: 'marcos' }, private: false },
        ]),
      };
    }
    throw new Error(`URL não esperada: ${url}`);
  };

  const conectorGithub = new ConectorGitHub({ homeDir, fetchFn: fetchFake, execFileFn: execGitFake });
  const workspaces = new GerenciadorWorkspaces({ homeDir, execFileFn: execGitFake });
  const ptyInstancias = [];
  const mgr = new GerenciadorTerminais({
    ptyFactory: (cmd, args, opts) => {
      const p = { pid: 3000 + ptyInstancias.length, opts, onData: () => {}, onExit: () => {}, write: () => {}, resize: () => {}, kill: () => {} };
      ptyInstancias.push(p);
      return p;
    },
    raizPadrao: homeDir,
    obterRaizesExtras: () => workspaces.caminhosAutorizados(),
    resolverPerfil: (id) => ({ perfil: { id, nome: id, cor: '#58a6ff' }, comando: id, args: [] }),
  });

  const srv = criarServidor({
    gerenciador: mgr,
    raiz: homeDir,
    porta: 0,
    token: 'tok-multi-123',
    conectorGithub,
    workspaces,
  });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());

  const headersMutacao = {
    'Content-Type': 'application/json',
    'X-Harness-Token': 'tok-multi-123',
    Origin: `http://127.0.0.1:${porta}`,
  };

  // 1. Conecta com token e lista repositórios
  const resAuth = await requisicao(porta, {
    method: 'POST',
    path: '/api/github/token',
    headers: headersMutacao,
    body: JSON.stringify({ token: 'ghp_valid_token_abc' }),
  });
  assert.equal(resAuth.status, 200);
  assert.equal(JSON.parse(resAuth.body).status.usuario.login, 'marcos');

  // 2. Inclui 2 repositórios de uma só vez com SDD inicializado
  const resIncluir = await requisicao(porta, {
    method: 'POST',
    path: '/api/workspaces/incluir',
    headers: headersMutacao,
    body: JSON.stringify({
      repositorios: [
        { owner: 'marcos', repo: 'servico-pagamentos', privado: true },
        { owner: 'marcos', repo: 'motor-risco', privado: false },
      ],
      inicializarSdd: true,
    }),
  });
  assert.equal(resIncluir.status, 201);
  const wsDados = JSON.parse(resIncluir.body).workspaces;
  assert.equal(wsDados.repositorios.length, 2);

  // 3. Troca repositório ativo para marcos/motor-risco e abre abas PTY nos dois repositórios autorizados
  const resAtivar = await requisicao(porta, {
    method: 'POST',
    path: '/api/workspaces/ativar',
    headers: headersMutacao,
    body: JSON.stringify({ id: 'marcos/motor-risco' }),
  });
  assert.equal(resAtivar.status, 200);

  const repoPagamentos = wsDados.repositorios.find((r) => r.id === 'marcos/servico-pagamentos');
  const repoRisco = wsDados.repositorios.find((r) => r.id === 'marcos/motor-risco');

  const aba1 = await requisicao(porta, {
    method: 'POST',
    path: '/api/terminais',
    headers: headersMutacao,
    body: JSON.stringify({ perfilId: 'claude-code', cwd: repoPagamentos.caminhoLocal }),
  });
  assert.equal(aba1.status, 201);

  const aba2 = await requisicao(porta, {
    method: 'POST',
    path: '/api/terminais',
    headers: headersMutacao,
    body: JSON.stringify({ perfilId: 'antigravity', cwd: repoRisco.caminhoLocal }),
  });
  assert.equal(aba2.status, 201);

  // 4. Bloqueia tentativa de abrir terminal em pasta fora dos repositórios autorizados
  const abaProibida = await requisicao(porta, {
    method: 'POST',
    path: '/api/terminais',
    headers: headersMutacao,
    body: JSON.stringify({ perfilId: 'shell', cwd: dirExterno }),
  });
  assert.equal(abaProibida.status, 400);
});
