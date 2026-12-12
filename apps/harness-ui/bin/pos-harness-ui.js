#!/usr/bin/env node
import { resolve } from 'node:path';
import pty from 'node-pty';
import { GerenciadorTerminais } from '../src/gerenciador.js';
import { ConectorGitHub } from '../src/github-auth.js';
import { GerenciadorWorkspaces } from '../src/workspaces.js';
import { GerenciadorAgentes } from '../src/agentes.js';
import { criarServidor } from '../src/servidor.js';

const args = process.argv.slice(2);
const env = { ...process.env };
const mapa = {
  '--porta': 'PORTA',
  '--host': 'HOST',
  '--raiz': 'HARNESS_RAIZ',
  '--painel-ia': 'PAINEL_IA_URL',
  '--home': 'SDD_HARNESS_HOME',
};

for (let i = 0; i < args.length; i++) {
  if (args[i] === '-h' || args[i] === '--help') {
    process.stdout.write(
      'sdd-harness ui: interface web local com abas PTY dedicadas, conexão GitHub e múltiplos repositórios.\n' +
      'Uso: pos-harness-ui [--porta 4318] [--host 127.0.0.1] [--raiz <dir>] [--home <dir>] [--painel-ia http://127.0.0.1:4317]\n',
    );
    process.exit(0);
  }
  const chave = mapa[args[i]];
  if (!chave || args[i + 1] === undefined) {
    process.stderr.write(`argumento inválido: ${args[i]}\n`);
    process.exit(2);
  }
  env[chave] = args[++i];
}

const host = env.HOST || '127.0.0.1';
const porta = Number(env.PORTA || 4318);
const raiz = resolve(env.HARNESS_RAIZ || process.cwd());
const painelIaUrl = env.PAINEL_IA_URL || 'http://127.0.0.1:4317';

const conectorGithub = new ConectorGitHub({ homeDir: env.SDD_HARNESS_HOME });
const workspaces = new GerenciadorWorkspaces({ homeDir: env.SDD_HARNESS_HOME });

const agentes = new GerenciadorAgentes({ homeDir: env.SDD_HARNESS_HOME });

const gerenciador = new GerenciadorTerminais({
  ptyFactory: (cmd, cmdArgs, opts) => pty.spawn(cmd, cmdArgs, opts),
  raizPadrao: workspaces.listar().ativo?.caminhoLocal || raiz,
  obterRaizesExtras: () => workspaces.caminhosAutorizados(),
  obterAmbienteExtra: (perfilId) => agentes.ambientePara(perfilId),
});

const servidor = criarServidor({
  gerenciador,
  raiz,
  host,
  porta,
  painelIaUrl,
  conectorGithub,
  workspaces,
  agentes,
});
const info = await servidor.iniciar();
process.stdout.write(`SDD Harness UI em ${info.url} · Painel de IA ${painelIaUrl}\n`);

let encerrando = false;
for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, async () => {
    if (encerrando) return;
    encerrando = true;
    await servidor.parar();
    process.exit(0);
  });
}
