import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listarProjetos, normalizarDaApi, normalizarDoGh, listarDoGh } from '../src/projetos.js';

// Envelope real gravado na T011 (gh 2.105.0); os campos pedidos aqui são os válidos listados em repo_list_campos.json.
const gravado = JSON.parse(readFileSync(new URL('./fixtures/cli/gh/repo_list_json.json', import.meta.url), 'utf8'));
const campos = JSON.parse(readFileSync(new URL('./fixtures/cli/gh/repo_list_campos.json', import.meta.url), 'utf8'));

const ghStdout = JSON.stringify([
  { nameWithOwner: 'acme/api', url: 'https://github.com/acme/api', isPrivate: true },
  { nameWithOwner: 'acme/web', url: 'https://github.com/acme/web', isPrivate: false },
]);
const apiLista = [
  { id: 'acme/api', nomeCompleto: 'acme/api', owner: 'acme', repo: 'api', privado: true },
  { id: 'acme/web', nomeCompleto: 'acme/web', owner: 'acme', repo: 'web', privado: false },
];
const nenhum = () => false;

test('fixture real do gh tem o envelope esperado', () => {
  assert.equal(gravado.codigo, 0);
  assert.deepEqual(JSON.parse(gravado.stdout).length, 3);
  assert.ok(JSON.stringify(campos).includes('nameWithOwner'));
});

test('API da base e gh gravado devolvem a mesma lista normalizada', async () => {
  const daApi = normalizarDaApi(apiLista, { temHarnessFn: nenhum });
  const execFn = async (cmd, args) => {
    assert.equal(cmd, 'gh');
    assert.deepEqual(args.slice(0, 3), ['repo', 'list', '--json']);
    return { stdout: ghStdout };
  };
  const doGh = await listarDoGh({ execFileFn: execFn, temHarnessFn: nenhum });
  assert.deepEqual(doGh, daApi);
  assert.deepEqual(daApi[0], {
    id: 'acme/api', origem: 'github', caminho: null, remoto: 'https://github.com/acme/api', temHarness: false,
  });
});

test('normalizarDoGh aceita saída crua e rejeita JSON inválido', () => {
  assert.equal(normalizarDoGh(ghStdout, { temHarnessFn: nenhum }).length, 2);
  assert.throws(() => normalizarDoGh('nao json', { temHarnessFn: nenhum }));
});

test('locais registrados entram com origem local e temHarness', async () => {
  const locais = [{ id: 'local/x', caminhoLocal: '/tmp/x', origem: 'local' }];
  const r = await listarProjetos({
    listarApi: async () => [], listarGh: async () => [], locais, temHarnessFn: (p) => p === '/tmp/x',
  });
  assert.deepEqual(r.projetos, [{ id: 'local/x', origem: 'local', caminho: '/tmp/x', temHarness: true }]);
});

test('falha de uma fonte não esconde a outra', async () => {
  const r = await listarProjetos({
    listarApi: async () => { throw new Error('sem conexão'); },
    listarGh: async () => normalizarDoGh(ghStdout, { temHarnessFn: nenhum }),
    locais: [], temHarnessFn: nenhum,
  });
  assert.equal(r.projetos.length, 2);
  assert.equal(r.erros.length, 1);
  assert.match(r.erros[0].fonte, /api/);
  assert.match(r.erros[0].mensagem, /sem conexão/);
});

test('mesmo repositório vindo das duas fontes não duplica e herda o caminho local', async () => {
  const locais = [{ id: 'acme/api', caminhoLocal: '/w/acme/api', origem: 'github' }];
  const r = await listarProjetos({
    listarApi: async () => normalizarDaApi(apiLista, { temHarnessFn: nenhum }),
    listarGh: async () => normalizarDoGh(ghStdout, { temHarnessFn: nenhum }),
    locais, temHarnessFn: (p) => p === '/w/acme/api',
  });
  const api = r.projetos.filter((p) => p.id === 'acme/api');
  assert.equal(api.length, 1);
  assert.equal(api[0].caminho, '/w/acme/api');
  assert.equal(api[0].temHarness, true);
});

// ---- T041 · projeto novo (RF-102, D-086, Art. IV) ----
import { mkdtempSync, existsSync as existe, readFileSync as ler, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as juntar } from 'node:path';
import { execFile as execFileReal } from 'node:child_process';
import { promisify as prometer } from 'node:util';
import { criarProjetoNovo, validarNomeProjeto, ErroProjeto } from '../src/projetos.js';

const execReal = prometer(execFileReal);
const TOKEN = 'ghp_0123456789abcdefghijABCDEFGHIJ012345';

function base() { return mkdtempSync(juntar(tmpdir(), 'proj-novo-')); }

/** Executor gravado: git roda de verdade (local, sem rede); gh é falso. */
function executor({ ghStdout = 'https://github.com/acme/demo\n', ghFalha = null } = {}) {
  const chamadas = [];
  const fn = async (cmd, args, opts = {}) => {
    chamadas.push({ cmd, args: [...args], opts });
    if (cmd === 'gh') {
      if (ghFalha) throw ghFalha;
      return { stdout: ghStdout, stderr: '' };
    }
    if (cmd === 'git') return execReal('git', args, { ...opts, shell: false, windowsHide: true });
    throw new Error(`comando inesperado: ${cmd}`);
  };
  return { fn, chamadas };
}

const HOSTIS = ['..', '.', 'a/b', 'a\\b', '-flag', '--upload-pack=x', 'com espaco', 'a;rm', 'a\u0000b', 'a\u001bb',
  'a\u202eb', 'nome\n', '', 'x'.repeat(101), 'ação', 'CON', 'nul', 'termina.', 'a$(id)', 'a`id`', 'a|b', 'a&b'];

for (const nome of HOSTIS) {
  test(`nome hostil ${JSON.stringify(nome)} recusado antes de qualquer comando`, async () => {
    const { fn, chamadas } = executor();
    let inicializou = false;
    let registrou = false;
    const dir = base();
    try {
      await assert.rejects(
        criarProjetoNovo({ nome, dirBase: dir, github: { criar: true }, execFileFn: fn,
          inicializar: async () => { inicializou = true; }, registrar: async () => { registrou = true; } }),
        (e) => e instanceof ErroProjeto && e.codigo === 'validacao' && e.retentavel === false,
      );
      assert.equal(chamadas.length, 0);
      assert.equal(inicializou, false);
      assert.equal(registrou, false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test('validarNomeProjeto aceita nomes do padrão RF-102', () => {
  for (const ok of ['demo', 'meu-projeto_2', 'a.b', '.github', 'X'.repeat(100)]) assert.equal(validarNomeProjeto(ok), ok);
});

test('projeto novo: git init, .harness/ pela T031, gh com --private e sem --push, origin sem credencial', async () => {
  const dir = base();
  const { fn, chamadas } = executor();
  let registrado = null;
  try {
    const r = await criarProjetoNovo({ nome: 'demo', dirBase: dir, github: { criar: true }, execFileFn: fn,
      registrar: async (p) => { registrado = p; } });
    const caminho = juntar(dir, 'demo');
    assert.deepEqual(r.projeto, { id: 'demo', origem: 'novo', caminho, remoto: 'https://github.com/acme/demo', temHarness: true });
    assert.equal(r.erroRemoto, undefined);
    assert.deepEqual(registrado, r.projeto);
    assert.ok(existe(juntar(caminho, '.git')));
    assert.ok(existe(juntar(caminho, '.harness', 'config.json')));
    const gh = chamadas.filter((c) => c.cmd === 'gh');
    assert.equal(gh.length, 1);
    assert.deepEqual(gh[0].args, ['repo', 'create', 'demo', '--private']);
    assert.ok(!gh[0].args.includes('--push'));
    assert.ok(chamadas.every((c) => c.opts.shell === false));
    // git init vem antes do gh
    assert.equal(chamadas[0].cmd, 'git');
    assert.ok(chamadas[0].args.includes('init'));
    const config = ler(juntar(caminho, '.git', 'config'), 'utf8');
    assert.match(config, /url = https:\/\/github\.com\/acme\/demo/);
    assert.doesNotMatch(config, /ghp_|@github\.com/);
    for (const c of chamadas) assert.ok(!c.args.some((a) => /ghp_|gho_|github_pat_|@github\.com/.test(a)));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('visibilidade pública só quando pedida explicitamente, e ainda sem --push', async () => {
  const dir = base();
  const { fn, chamadas } = executor();
  try {
    await criarProjetoNovo({ nome: 'pub', dirBase: dir, github: { criar: true, visibilidade: 'public' }, execFileFn: fn });
    const gh = chamadas.find((c) => c.cmd === 'gh');
    assert.deepEqual(gh.args, ['repo', 'create', 'pub', '--public']);
    await assert.rejects(
      criarProjetoNovo({ nome: 'x', dirBase: dir, github: { criar: true, visibilidade: 'internal' }, execFileFn: fn }),
      (e) => e.codigo === 'validacao',
    );
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('sem github.criar nenhum gh é chamado e remoto fica null', async () => {
  const dir = base();
  const { fn, chamadas } = executor();
  try {
    const r = await criarProjetoNovo({ nome: 'so-local', dirBase: dir, execFileFn: fn });
    assert.equal(r.projeto.remoto, null);
    assert.ok(!chamadas.some((c) => c.cmd === 'gh'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('falha remota mantém o projeto local registrado com remoto null e o erro sem token', async () => {
  const dir = base();
  const falha = Object.assign(new Error(`HTTP 401: Bad credentials (token ${TOKEN})`), { code: 1 });
  const { fn } = executor({ ghFalha: falha });
  let registrado = null;
  try {
    const r = await criarProjetoNovo({ nome: 'demo', dirBase: dir, github: { criar: true }, execFileFn: fn,
      registrar: async (p) => { registrado = p; } });
    assert.equal(r.projeto.remoto, null);
    assert.deepEqual(registrado, r.projeto);
    assert.ok(existe(juntar(dir, 'demo', '.harness')));
    assert.equal(r.erroRemoto.codigo, 'remoto_falhou');
    assert.equal(r.erroRemoto.retentavel, true);
    assert.doesNotMatch(r.erroRemoto.erro, /ghp_/);
    assert.doesNotMatch(ler(juntar(dir, 'demo', '.git', 'config'), 'utf8'), /remote "origin"/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('URL devolvida pelo gh com credencial não vira origin', async () => {
  const dir = base();
  const { fn, chamadas } = executor({ ghStdout: `https://x-access-token:${TOKEN}@github.com/acme/demo\n` });
  try {
    const r = await criarProjetoNovo({ nome: 'demo', dirBase: dir, github: { criar: true }, execFileFn: fn });
    assert.equal(r.projeto.remoto, null);
    assert.equal(r.erroRemoto.codigo, 'remoto_falhou');
    assert.doesNotMatch(JSON.stringify(r), /ghp_/);
    assert.doesNotMatch(ler(juntar(dir, 'demo', '.git', 'config'), 'utf8'), /ghp_|remote "origin"/);
    assert.ok(!chamadas.some((c) => c.args.includes('remote')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('diretório já existente é recusado sem rodar comando', async () => {
  const dir = base();
  const { fn, chamadas } = executor();
  try {
    await criarProjetoNovo({ nome: 'demo', dirBase: dir, execFileFn: fn });
    const antes = chamadas.length;
    await assert.rejects(criarProjetoNovo({ nome: 'demo', dirBase: dir, execFileFn: fn }), (e) => e.codigo === 'ja_existe');
    assert.equal(chamadas.length, antes);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('T086: dirBase que ainda não existe (primeiro projeto novo de uma instalação limpa) é criado', async () => {
  const dir = base();
  const { fn } = executor();
  const dirBase = juntar(dir, 'novos');
  try {
    assert.equal(existe(dirBase), false);
    const r = await criarProjetoNovo({ nome: 'primeiro', dirBase, execFileFn: fn });
    assert.equal(r.projeto.temHarness, true);
    assert.ok(existe(juntar(dirBase, 'primeiro', '.harness')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
