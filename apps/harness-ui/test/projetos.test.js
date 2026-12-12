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
