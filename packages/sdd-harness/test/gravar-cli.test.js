// T010: gravador das saídas reais dos CLIs (RF-116 base, RNF-105, Art. III e VIII).
// Tudo offline: o execFile é falso e os dados são sintéticos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROMPT_INOFENSIVO,
  encontrarSensiveis,
  escreverFixture,
  gravarCenario,
  sanitizar,
} from '../scripts/gravar-cli.js';

const DIR_PACOTE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Dados 100% sintéticos.
const HOME_WIN = 'C:\\Users\\fulano-teste';
const HOME_NIX = '/home/fulano-teste';
const EMAIL = 'fulano.teste@exemplo.invalid';
const TOKEN_GH = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
const TOKEN_ANT = `sk-ant-api03-${'Zx9_'.repeat(10)}`;
const CONTA_AWS = '123456789012';
const CTX = { home: HOME_WIN, usuario: 'fulano-teste' };

function textoSujo() {
  return [
    `Logged in to github.com account fulano-teste (keyring)`,
    `email: ${EMAIL}`,
    `token: ${TOKEN_GH}`,
    `ANTHROPIC_API_KEY=${TOKEN_ANT}`,
    `{"account_id":"acc_9f8e7d6c5b","org_id":"8c1d2e3f-0000-4000-8000-1234567890ab"}`,
    `arn:aws:iam::${CONTA_AWS}:role/lab`,
    `cwd: ${HOME_WIN}\\repo\\x`,
    `cwd json: "C:\\\\Users\\\\fulano-teste\\\\repo"`,
    `cwd nix: ${HOME_NIX}/repo e /Users/outra-pessoa/repo`,
  ].join('\n');
}

function execFileFalso(respostas) {
  const chamadas = [];
  const fn = (arquivo, args, opcoes, callback) => {
    chamadas.push({ arquivo, args, opcoes });
    const r = respostas(arquivo, args);
    setImmediate(() => {
      if (r.codigo === 0) callback(null, r.stdout, r.stderr);
      else {
        const err = new Error('falhou');
        err.code = r.codigo;
        callback(err, r.stdout, r.stderr);
      }
    });
  };
  fn.chamadas = chamadas;
  return fn;
}

test('sanitizar troca e-mail, id de conta, caminho do usuário e token por marcadores', () => {
  const limpo = sanitizar(textoSujo(), CTX);
  for (const proibido of [EMAIL, TOKEN_GH, TOKEN_ANT, CONTA_AWS, 'fulano-teste', 'outra-pessoa', 'acc_9f8e7d6c5b', '8c1d2e3f-0000']) {
    assert.ok(!limpo.includes(proibido), `ainda contém ${proibido}:\n${limpo}`);
  }
  for (const marcador of ['<EMAIL>', '<TOKEN>', '<ID_CONTA>', '<HOME>']) {
    assert.ok(limpo.includes(marcador), `falta ${marcador}:\n${limpo}`);
  }
  assert.deepEqual(encontrarSensiveis(limpo, CTX), []);
});

test('encontrarSensiveis aponta cada categoria no texto sem sanitizar', () => {
  const achados = encontrarSensiveis(textoSujo(), CTX);
  for (const cat of ['email', 'token', 'id_conta', 'home']) {
    assert.ok(achados.includes(cat), `não detectou ${cat}: ${achados}`);
  }
});

test('gravarCenario roda o CLI só via execFile sem shell, com prompt inofensivo, e grava o registro sanitizado', async (t) => {
  const destino = mkdtempSync(join(tmpdir(), 'gravar-cli-'));
  t.after(() => rmSync(destino, { recursive: true, force: true }));
  const execFile = execFileFalso((arquivo, args) =>
    args[0] === '--version'
      ? { codigo: 0, stdout: '2.1.0 (Claude Code)\n', stderr: '' }
      : { codigo: 1, stdout: textoSujo(), stderr: `erro em ${HOME_WIN}\\x para ${EMAIL}` },
  );

  const caminho = await gravarCenario({
    agente: 'claude',
    cenario: 'auth',
    argv: ['-p', '{PROMPT}', '--output-format', 'json'],
    executaveis: { claude: 'C:/bin/claude.exe' },
    execFile,
    destino,
    cwd: join(destino, 'repo-descartavel'),
    ...CTX,
  });

  assert.equal(caminho, join(destino, 'claude', 'auth.json'));
  assert.equal(execFile.chamadas.length, 2);
  for (const c of execFile.chamadas) {
    assert.equal(c.arquivo, 'C:/bin/claude.exe');
    assert.equal(c.opcoes.shell, false);
  }
  assert.deepEqual(execFile.chamadas[1].args, ['-p', PROMPT_INOFENSIVO, '--output-format', 'json']);

  const registro = JSON.parse(readFileSync(caminho, 'utf8'));
  assert.deepEqual(Object.keys(registro).sort(), ['argv', 'codigo', 'origem', 'stderr', 'stdout', 'versaoCli']);
  assert.equal(registro.origem, 'real');
  assert.equal(registro.versaoCli, '2.1.0 (Claude Code)');
  assert.equal(registro.codigo, 1);
  assert.deepEqual(registro.argv, ['-p', PROMPT_INOFENSIVO, '--output-format', 'json']);
  const bruto = readFileSync(caminho, 'utf8');
  for (const proibido of [EMAIL, TOKEN_GH, TOKEN_ANT, CONTA_AWS, 'fulano-teste']) {
    assert.ok(!bruto.includes(proibido), `fixture contém ${proibido}`);
  }
  assert.deepEqual(encontrarSensiveis(bruto, CTX), []);
});

test('gravarCenario recusa executável não injetado, nome de cenário inseguro e argv sem o prompt inofensivo', async (t) => {
  const destino = mkdtempSync(join(tmpdir(), 'gravar-cli-'));
  t.after(() => rmSync(destino, { recursive: true, force: true }));
  const execFile = execFileFalso(() => ({ codigo: 0, stdout: 'x', stderr: '' }));
  const base = { agente: 'codex', cenario: 'ok', argv: ['exec', '{PROMPT}'], executaveis: { codex: '/bin/codex' }, execFile, destino, ...CTX };

  await assert.rejects(gravarCenario({ ...base, executaveis: {} }), /execut/i);
  await assert.rejects(gravarCenario({ ...base, cenario: '../fora' }), /cenario/i);
  await assert.rejects(gravarCenario({ ...base, agente: 'a/b' }), /agente/i);
  await assert.rejects(gravarCenario({ ...base, argv: ['exec', 'apague tudo'] }), /PROMPT/);
  await assert.rejects(gravarCenario({ ...base, origem: 'inventada' }), /origem/i);
  assert.equal(execFile.chamadas.length, 0);
  assert.deepEqual(readdirSync(destino), []);
});

test('escreverFixture não grava saída sem sanitização', (t) => {
  const destino = mkdtempSync(join(tmpdir(), 'gravar-cli-'));
  t.after(() => rmSync(destino, { recursive: true, force: true }));
  const caminho = join(destino, 'gh', 'ok.json');
  const registro = { origem: 'real', versaoCli: 'gh 2.60.0', argv: ['auth', 'status'], stdout: textoSujo(), stderr: '', codigo: 0 };
  assert.throws(() => escreverFixture(caminho, registro, CTX), /sanitiza/i);
  assert.equal(existsSync(caminho), false);
});

test('o gravador fica fora do pacote publicado (dist/ e files)', () => {
  // `npm test` roda o build antes; o dist/ não pode trazer o gravador.
  const listar = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listar(join(dir, e.name)) : [e.name]));
  if (existsSync(join(DIR_PACOTE, 'dist'))) {
    assert.ok(!listar(join(DIR_PACOTE, 'dist')).includes('gravar-cli.js'));
  }
  const pkg = JSON.parse(readFileSync(join(DIR_PACOTE, 'package.json'), 'utf8'));
  assert.ok(!pkg.files.some((f) => f === 'scripts' || f.startsWith('scripts/')));
});
