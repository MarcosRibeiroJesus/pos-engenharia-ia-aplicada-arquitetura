import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATALOGO_AGENTES, GerenciadorAgentes } from '../src/agentes.js';
import { GerenciadorTerminais } from '../src/gerenciador.js';

function novoHome() {
  return mkdtempSync(join(tmpdir(), 'sdd-agentes-'));
}

test('catálogo não cita assinatura, plano ou conta de ninguém', () => {
  const texto = JSON.stringify(CATALOGO_AGENTES);
  assert.doesNotMatch(texto, /assinatura|subscri|\bPro\b|plano pessoal|Pro do dono/i);
});

test('catálogo oferece login pelo navegador, token ou chave para cada agente', () => {
  const claude = CATALOGO_AGENTES.find((a) => a.id === 'claude-code');
  const tipos = claude.metodos.map((m) => m.tipo);
  assert.ok(tipos.includes('terminal'));
  assert.ok(tipos.includes('terminal-e-chave'));
  assert.ok(tipos.includes('chave'));
});

test('estado público não traz chave nem token', () => {
  const home = novoHome();
  const ag = new GerenciadorAgentes({ homeDir: home });
  ag.definirSelecao(['claude-code']);
  ag.conectar({ agente: 'claude-code', metodo: 'chave-api', chave: 'sk-ant-teste-1234567890' });
  const estado = JSON.stringify(ag.estadoPublico());
  assert.doesNotMatch(estado, /sk-ant-teste/);
  assert.equal(ag.estadoPublico().agentes.find((a) => a.id === 'claude-code').conexao.metodo, 'chave-api');
});

test('configurado só depois de escolher pelo menos um agente', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  assert.equal(ag.estadoPublico().configurado, false);
  ag.definirSelecao(['copilot']);
  assert.equal(ag.estadoPublico().configurado, true);
});

test('seleção rejeita agente fora do catálogo e id malformado', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  assert.throws(() => ag.definirSelecao(['nao-existe']), /desconhecido/);
  assert.throws(() => ag.definirSelecao(['../../etc']), /desconhecido/);
  assert.throws(() => ag.definirSelecao('claude-code'), /inválida/);
});

test('chave de API é validada (tamanho e sem espaços)', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  assert.throws(() => ag.conectar({ agente: 'antigravity', metodo: 'chave-api', chave: 'curta' }), /8 a 500/);
  assert.throws(() => ag.conectar({ agente: 'antigravity', metodo: 'chave-api', chave: 'com espaco aqui' }), /espaços/);
  assert.throws(() => ag.conectar({ agente: 'antigravity', metodo: 'chave-api', chave: '' }), /8 a 500/);
});

test('forma inexistente para o agente é recusada', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  assert.throws(() => ag.conectar({ agente: 'copilot', metodo: 'chave-api', chave: 'valor-valido-123' }), /forma de conexão desconhecida/);
});

test('arquivo de agentes é gravado com permissão 0600 fora do repositório', { skip: process.platform === 'win32' }, () => {
  const home = novoHome();
  const ag = new GerenciadorAgentes({ homeDir: home });
  ag.conectar({ agente: 'copilot', metodo: 'token', chave: 'ghp_teste_valor_12345' });
  const modo = statSync(join(home, 'agentes.json')).mode & 0o777;
  assert.equal(modo, 0o600);
});

test('ambiente do agente recebe a variável só para forma com chave', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  ag.conectar({ agente: 'claude-code', metodo: 'chave-api', chave: 'sk-ant-api-valor-123' });
  assert.deepEqual(ag.ambientePara('claude-code'), { ANTHROPIC_API_KEY: 'sk-ant-api-valor-123' });
  ag.conectar({ agente: 'claude-code', metodo: 'login-navegador' });
  assert.deepEqual(ag.ambientePara('claude-code'), {});
  assert.deepEqual(ag.ambientePara('shell'), {});
});

test('login pelo terminal usa só o comando do catálogo', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  assert.deepEqual(ag.execucaoLogin('claude-code', 'token-oauth'), { comando: null, args: ['setup-token'] });
  assert.deepEqual(ag.execucaoLogin('copilot', 'login-navegador'), { comando: 'copilot', args: ['login'] });
  assert.throws(() => ag.execucaoLogin('antigravity', 'chave-api'), /não tem login/);
});

test('desconectar remove a conexão sem apagar a seleção', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  ag.definirSelecao(['claude-code']);
  ag.conectar({ agente: 'claude-code', metodo: 'chave-api', chave: 'sk-ant-api-valor-123' });
  const depois = ag.desconectar('claude-code');
  assert.equal(depois.agentes.find((a) => a.id === 'claude-code').conexao, null);
  assert.deepEqual(depois.selecionados, ['claude-code']);
});

test('métodos não verificados vêm marcados para a interface avisar', () => {
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  const metodos = ag.estadoPublico().agentes.flatMap((a) => a.metodos);
  assert.ok(metodos.some((m) => m.verificado === false));
  assert.ok(metodos.some((m) => m.verificado === true));
});

test('terminal do agente recebe a chave no ambiente e o login usa o comando da forma', () => {
  const home = novoHome();
  const ag = new GerenciadorAgentes({ homeDir: home });
  ag.conectar({ agente: 'claude-code', metodo: 'chave-api', chave: 'sk-ant-api-valor-123' });
  const chamadas = [];
  const gerenciador = new GerenciadorTerminais({
    ptyFactory: (cmd, args, opts) => {
      chamadas.push({ cmd, args, env: opts.env });
      return { pid: 1, onData() {}, onExit() {}, write() {}, resize() {}, kill() {} };
    },
    raizPadrao: home,
    resolverPerfil: (id) => ({ perfil: { id, nome: id, cor: '#000' }, comando: 'fake-cli', args: [] }),
    envPadrao: {},
    obterAmbienteExtra: (perfilId) => ag.ambientePara(perfilId),
  });
  gerenciador.criar({ perfilId: 'claude-code' });
  gerenciador.criar({ perfilId: 'claude-code', execucao: ag.execucaoLogin('claude-code', 'token-oauth') });
  assert.equal(chamadas[0].env.ANTHROPIC_API_KEY, 'sk-ant-api-valor-123');
  assert.equal(chamadas[1].cmd, 'fake-cli');
  assert.deepEqual(chamadas[1].args, ['setup-token']);
  assert.equal(chamadas[1].env.ANTHROPIC_API_KEY, 'sk-ant-api-valor-123');
  assert.equal(existsSync(join(home, 'agentes.json')), true);
  assert.match(readFileSync(join(home, 'agentes.json'), 'utf8'), /sk-ant-api-valor-123/);
});

test('catálogo lista codex com login pelo CLI e sem campo de chave de API (D-082, RF-116, RNF-107)', () => {
  const codex = CATALOGO_AGENTES.find((a) => a.id === 'codex');
  assert.ok(codex, 'codex deve estar no catálogo');
  assert.equal(codex.nome, 'Codex');
  assert.ok(codex.metodos.length >= 1);
  assert.ok(codex.metodos.some((m) => m.tipo === 'terminal' && m.login));
  for (const m of codex.metodos) {
    assert.notEqual(m.tipo, 'chave');
    assert.notEqual(m.tipo, 'terminal-e-chave');
    assert.equal(m.variavel, undefined);
  }
  assert.doesNotMatch(JSON.stringify(codex), /API_KEY|chave de API/i);
  const ag = new GerenciadorAgentes({ homeDir: novoHome() });
  assert.deepEqual(ag.execucaoLogin('codex', 'login-navegador'), { comando: 'codex', args: ['login'] });
  assert.deepEqual(ag.ambientePara('codex'), {});
});

test('os três agentes antigos continuam no catálogo, na mesma ordem e com as mesmas formas', () => {
  const antigos = CATALOGO_AGENTES.slice(0, 3).map((a) => [a.id, a.metodos.map((m) => m.id)]);
  assert.deepEqual(antigos, [
    ['claude-code', ['login-navegador', 'token-oauth', 'chave-api']],
    ['antigravity', ['login-navegador', 'chave-api']],
    ['copilot', ['login-navegador', 'token']],
  ]);
});
