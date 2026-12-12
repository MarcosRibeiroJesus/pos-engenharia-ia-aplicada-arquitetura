import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iniciarEcossistema } from '../src/orquestrador.js';

const DIR_PACOTE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(DIR_PACOTE, 'bin', 'sdd-harness.js');

test('iniciarEcossistema sobe Painel de IA e Harness UI integrados em portas dinâmicas e encerra limpo', async (t) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'sdd-eco-test-'));
  let eco = null;
  t.after(async () => {
    if (eco) await eco.parar();
    rmSync(homeDir, { recursive: true, force: true });
  });

  const logSilencioso = { log() {}, error() {} };
  eco = await iniciarEcossistema({
    portaUi: 0,
    portaPainel: 0,
    homeDir,
    raiz: homeDir,
    abrirNavegador: false,
    ptyFactory: () => ({ pid: 1, onData() {}, onExit() {}, write() {}, resize() {}, kill() {} }),
    log: logSilencioso,
  });

  const rPainel = await fetch(`${eco.urlPainel}/healthz`);
  assert.equal(rPainel.status, 200);
  assert.equal(await rPainel.text(), 'ok');

  const rUi = await fetch(`${eco.urlUi}/api/bootstrap`);
  assert.equal(rUi.status, 200);
  const boot = await rUi.json();
  assert.equal(boot.painelIaUrl, eco.urlPainel);
  assert.ok(Array.isArray(boot.workspaces.repositorios));
});

test('CLI sdd-harness --version e subcomando bootstrap funcionam em qualquer pasta vazia', (t) => {
  const homeDir = mkdtempSync(join(tmpdir(), 'sdd-cli-home-'));
  const repoDir = mkdtempSync(join(tmpdir(), 'sdd-cli-repo-'));
  t.after(() => {
    rmSync(homeDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  });

  const ver = execFileSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' }).trim();
  assert.equal(ver, '0.8.0');

  const out = execFileSync(process.execPath, [BIN, 'bootstrap', repoDir], {
    encoding: 'utf8',
    env: { ...process.env, SDD_HARNESS_HOME: homeDir },
  });
  assert.match(out, /Estrutura SDD inicializada/);
  assert.ok(existsSync(join(repoDir, 'AGENTS.md')));
  assert.ok(existsSync(join(repoDir, 'harness', 'estado.json')));
});

// ---- T081: abrir o navegador só com URL local, sem shell e sem metacaractere do cmd.exe ----
import { abrirUrlNoNavegador, urlLocalSegura } from '../src/orquestrador.js';

test('T081: abrirUrlNoNavegador recusa URL não local ou com metacaractere e nunca liga o shell', () => {
  const chamadas = [];
  const execFile = (arquivo, args, opcoes) => { chamadas.push({ arquivo, args, opcoes }); };
  for (const ruim of ['http://127.0.0.1:4318/&calc', 'http://127.0.0.1:4318/?a=1&b=2', 'http://evil.example:80/',
    'https://127.0.0.1:4318/', 'http://127.0.0.1:4318/"^%x', 'file:///c:/x', 'http://0.0.0.0:4318', null]) {
    assert.equal(urlLocalSegura(ruim), false, String(ruim));
    assert.equal(abrirUrlNoNavegador(ruim, { plataforma: 'win32', execFile }), false, String(ruim));
  }
  assert.equal(chamadas.length, 0);
  for (const plataforma of ['win32', 'darwin', 'linux']) {
    assert.equal(abrirUrlNoNavegador('http://127.0.0.1:4318', { plataforma, execFile }), true);
  }
  assert.deepEqual(chamadas.map((c) => c.arquivo), ['cmd.exe', 'open', 'xdg-open']);
  assert.deepEqual(chamadas[0].args, ['/d', '/c', 'start', '', 'http://127.0.0.1:4318']);
  for (const c of chamadas) assert.equal(c.opcoes.shell, false);
});
