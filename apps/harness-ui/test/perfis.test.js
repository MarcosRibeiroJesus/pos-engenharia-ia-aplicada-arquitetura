import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listarPerfis, resolverPerfil, encontrarExecutavel, resolverExecutavel,
} from '../src/perfis.js';

test('lista os 4 perfis esperados (claude-code, antigravity, copilot, shell)', () => {
  const perfis = listarPerfis({
    platform: 'win32',
    env: { PATH: 'C:\\bin', PATHEXT: '.EXE;.CMD' },
    existsSync: (p) => p.endsWith('claude.exe') || p.endsWith('powershell.exe'),
  });
  assert.deepEqual(perfis.map((p) => p.id), ['claude-code', 'antigravity', 'copilot', 'shell']);
  assert.equal(perfis.find((p) => p.id === 'claude-code').disponivel, true);
  assert.equal(perfis.find((p) => p.id === 'antigravity').disponivel, false);
  assert.equal(perfis.find((p) => p.id === 'shell').disponivel, true);
});

test('copilot faz fallback para gh copilot quando binário copilot não existe', () => {
  const res = resolverPerfil('copilot', {
    platform: 'linux',
    env: { PATH: '/usr/bin' },
    existsSync: (p) => p === '/usr/bin/gh',
  });
  assert.equal(res.comando, '/usr/bin/gh');
  assert.deepEqual(res.args, ['copilot']);
});

test('rejeita perfil fora da allowlist (proteção contra execução arbitrária)', () => {
  assert.throws(
    () => resolverPerfil('rm-rf', { platform: 'linux', env: { PATH: '/usr/bin' }, existsSync: () => true }),
    /perfil desconhecido/i,
  );
});

test('encontrarExecutavel retorna null quando PATH não contém o binário', () => {
  const res = encontrarExecutavel('inexistente', {
    platform: 'win32',
    env: { PATH: 'C:\\vazio', PATHEXT: '.EXE' },
    existsSync: () => false,
  });
  assert.equal(res, null);
});

// --- T013 (resolução de executável sem shell, RNF-103 e RNF-105) ---
// Sistema de arquivos, plataforma, PATH e caminho do node são injetados: o teste
// roda igual em qualquer SO, offline e sem nenhum CLI real instalado.

const SHIM_NPM = [
  '@ECHO off',
  'GOTO start',
  ':find_dp0',
  'SET dp0=%~dp0',
  'EXIT /b',
  ':start',
  'SETLOCAL',
  'CALL :find_dp0',
  '',
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ') ELSE (',
  '  SET "_prog=node"',
  '  SET PATHEXT=%PATHEXT:;.JS;=;%',
  ')',
  '',
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@sintetico\\agente-cli\\cli.js" %*',
  '',
].join('\r\n');

function fsFalso(arquivos) {
  const mapa = new Map(Object.entries(arquivos).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    existsSync: (p) => mapa.has(p.toLowerCase()),
    readFileSync: (p) => {
      const chave = p.toLowerCase();
      if (!mapa.has(chave)) {
        const e = new Error(`ENOENT: ${p}`);
        e.code = 'ENOENT';
        throw e;
      }
      return mapa.get(chave);
    },
  };
}

const NODE_FALSO = 'C:\\Programas\\nodejs\\node.exe';

test('resolverExecutavel: shim .cmd do npm resolve para node + entrada .js, sem executar o .cmd', () => {
  const fs = fsFalso({
    'C:\\npm\\agente.cmd': SHIM_NPM,
    'C:\\npm\\node_modules\\@sintetico\\agente-cli\\cli.js': '// sintetico',
  });
  const r = resolverExecutavel('agente', {
    platform: 'win32',
    env: { PATH: 'C:\\npm', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
    execPath: NODE_FALSO,
    ...fs,
  });
  assert.equal(r.ok, true);
  assert.equal(r.comando, NODE_FALSO);
  assert.deepEqual(r.args, ['C:\\npm\\node_modules\\@sintetico\\agente-cli\\cli.js']);
  assert.equal(r.shell, false);
  assert.equal(r.origem, 'shim-npm');
});

test('resolverExecutavel: .exe tem preferência sobre o shim .cmd, mesmo em diretório posterior do PATH', () => {
  const fs = fsFalso({
    'C:\\npm\\agente.cmd': SHIM_NPM,
    'C:\\npm\\node_modules\\@sintetico\\agente-cli\\cli.js': '// sintetico',
    'C:\\nativo\\agente.exe': 'MZ',
  });
  const r = resolverExecutavel('agente', {
    platform: 'win32',
    env: { PATH: 'C:\\npm;C:\\nativo', PATHEXT: '.CMD;.EXE' },
    execPath: NODE_FALSO,
    ...fs,
  });
  assert.equal(r.ok, true);
  assert.equal(r.comando, 'C:\\nativo\\agente.exe');
  assert.deepEqual(r.args, []);
  assert.equal(r.shell, false);
});

test('resolverExecutavel: executável ausente devolve erro estruturado não retentável', () => {
  const r = resolverExecutavel('agente', {
    platform: 'win32',
    env: { PATH: 'C:\\vazio', PATHEXT: '.EXE;.CMD' },
    execPath: NODE_FALSO,
    ...fsFalso({}),
  });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'nao_encontrado');
  assert.equal(r.retentavel, false);
  assert.equal(typeof r.erro, 'string');
  assert.ok(Array.isArray(r.detalhes));
});

test('resolverExecutavel: .cmd que não é shim do npm (ou .bat) é recusado, nunca cai em shell', () => {
  for (const [arquivo, conteudo] of [
    ['C:\\bin\\agente.cmd', '@echo off\r\ncalc.exe & del /q *\r\n'],
    ['C:\\bin\\agente.bat', '@echo off\r\necho oi\r\n'],
  ]) {
    const r = resolverExecutavel('agente', {
      platform: 'win32',
      env: { PATH: 'C:\\bin', PATHEXT: '.EXE;.BAT;.CMD' },
      execPath: NODE_FALSO,
      ...fsFalso({ [arquivo]: conteudo }),
    });
    assert.equal(r.ok, false, arquivo);
    assert.equal(r.codigo, 'validacao', arquivo);
    assert.equal(r.retentavel, false, arquivo);
    assert.equal(r.shell, undefined, arquivo);
  }
});

test('resolverExecutavel: shim cuja entrada escapa do diretório do shim é recusado', () => {
  const malicioso = SHIM_NPM.replace(
    'node_modules\\@sintetico\\agente-cli\\cli.js',
    '..\\..\\Users\\outro\\x.js',
  );
  const r = resolverExecutavel('agente', {
    platform: 'win32',
    env: { PATH: 'C:\\npm\\bin', PATHEXT: '.CMD' },
    execPath: NODE_FALSO,
    ...fsFalso({ 'C:\\npm\\bin\\agente.cmd': malicioso, 'C:\\Users\\outro\\x.js': '' }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'validacao');
  assert.equal(r.retentavel, false);
});

test('resolverExecutavel: shim cuja entrada .js não existe devolve nao_encontrado', () => {
  const r = resolverExecutavel('agente', {
    platform: 'win32',
    env: { PATH: 'C:\\npm', PATHEXT: '.CMD' },
    execPath: NODE_FALSO,
    ...fsFalso({ 'C:\\npm\\agente.cmd': SHIM_NPM }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'nao_encontrado');
  assert.equal(r.retentavel, false);
});

test('resolverExecutavel: fora do Windows usa o binário do PATH sem tradução', () => {
  const r = resolverExecutavel('agente', {
    platform: 'linux',
    env: { PATH: '/usr/local/bin:/usr/bin' },
    ...fsFalso({ '/usr/bin/agente': '#!/usr/bin/env node' }),
  });
  assert.equal(r.ok, true);
  assert.equal(r.comando, '/usr/bin/agente');
  assert.deepEqual(r.args, []);
  assert.equal(r.shell, false);
});

test('resolverPerfil: perfil cujo CLI é shim .cmd sai como node + entrada + args do perfil', () => {
  const fs = fsFalso({
    'C:\\npm\\gh.cmd': SHIM_NPM,
    'C:\\npm\\node_modules\\@sintetico\\agente-cli\\cli.js': '// sintetico',
  });
  const res = resolverPerfil('copilot', {
    platform: 'win32',
    env: { PATH: 'C:\\npm', PATHEXT: '.EXE;.CMD' },
    execPath: NODE_FALSO,
    ...fs,
  });
  assert.equal(res.comando, NODE_FALSO);
  assert.deepEqual(res.args, ['C:\\npm\\node_modules\\@sintetico\\agente-cli\\cli.js', 'copilot']);
});

test('varredura: nenhum arquivo de src/** usa shell: true', () => {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const achados = [];
  const visitar = (dir) => {
    for (const nome of readdirSync(dir)) {
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) visitar(caminho);
      else if (/\.(c|m)?js$/.test(nome)) {
        const texto = readFileSync(caminho, 'utf8');
        if (/\bshell\s*:\s*true\b|['"]shell['"]\s*:\s*true\b/.test(texto)) achados.push(caminho);
      }
    }
  };
  visitar(raiz);
  assert.deepEqual(achados, []);
});
