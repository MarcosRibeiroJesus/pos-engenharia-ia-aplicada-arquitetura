// Motor de chat real do principal (T051, RF-122, RNF-107, D-081): `claude -p --output-format json`.
// Obedece à interface de T050; o parser é o `interpretarExecucao` (não duplicado aqui).
// Executor e binário injetáveis (RNF-105); nunca usa shell (RNF-103).
import { spawn } from 'node:child_process';
import { erro, interpretarExecucao, validarEnvio } from './interface.js';
import { resolverExecutavel } from '../perfis.js';

// Perfil restrito do principal, confirmado na T011 (flags-confirmadas.md): só leitura, sem MCP.
export const ARGS_RESTRITOS = Object.freeze([
  '--restricted',
  '--strict-mcp-config',
  '--tools', 'Read,Grep,Glob',
  '--permission-mode', 'dontAsk',
  '--disallowedTools', 'Bash(git push:*),Bash(git remote:*),Bash(gh:*),Bash(env:*),Bash(ssh:*)',
]);

const NOMES_REMOVIDOS = new Set([
  'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN',
  'GIT_ASKPASS', 'SSH_ASKPASS', 'SSH_AUTH_SOCK', 'GIT_SSH', 'GIT_SSH_VARIANT',
  'GIT_CONFIG', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
]);
const PADRAO_SENSIVEL = /TOKEN|SECRET|PASSWORD|API_KEY/i;
const PADRAO_PREFIXO = /^(GCM_|GIT_CONFIG_KEY_|GIT_CONFIG_VALUE_)/i;

// Ambiente do filho sem credenciais herdadas do pai (RNF-107). `extras` é o que o usuário
// escolheu de propósito (ex.: o token OAuth do login), vindo do agentes.json, nunca do pai.
export function ambienteDoMotor(env = process.env, extras = {}) {
  const saida = {};
  for (const [nome, valor] of Object.entries(env)) {
    if (valor === undefined) continue;
    if (NOMES_REMOVIDOS.has(nome.toUpperCase()) || PADRAO_SENSIVEL.test(nome) || PADRAO_PREFIXO.test(nome)) continue;
    saida[nome] = valor;
  }
  return { ...saida, ...extras };
}

export function montarArgs({ mensagem, sessionId, esquema }) {
  const args = ['-p', mensagem]; // o prompt logo depois de -p (flags variádicas engolem posicionais)
  if (sessionId) args.push('--resume', sessionId);
  args.push('--output-format', 'json');
  if (esquema) args.push('--json-schema', JSON.stringify(esquema));
  args.push(...ARGS_RESTRITOS);
  return args;
}

// Executor padrão: spawn sem shell, stdin fechado (evita a espera de 3 s do CLI).
export function executarProcesso({ comando, args, env, cwd, timeoutMs = 300000 }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let filho;
    try {
      filho = spawn(comando, args, { env, cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ stdout: '', stderr: String(e.message), codigo: 1 });
      return;
    }
    const timer = setTimeout(() => filho.kill(), timeoutMs);
    filho.stdout.on('data', (d) => { stdout += d; });
    filho.stderr.on('data', (d) => { stderr += d; });
    filho.on('error', (e) => { clearTimeout(timer); resolve({ stdout, stderr: `${stderr}${e.message}`, codigo: 1 }); });
    filho.on('close', (codigo) => { clearTimeout(timer); resolve({ stdout, stderr, codigo: codigo ?? 1 }); });
  });
}

export function criarMotorCli({
  executar = executarProcesso,
  binario = 'claude',
  env = process.env,
  extrasAmbiente = {},
  cwd,
  resolver = resolverExecutavel,
} = {}) {
  const filas = new Map(); // projeto -> cauda da fila serial

  async function rodar({ sessionId, mensagem, esquema }) {
    let comando = binario;
    let prefixo = [];
    if (executar === executarProcesso) {
      const r = resolver(binario, { env });
      if (!r.ok) return erro('autenticacao', `claude não encontrado: ${r.erro}`);
      comando = r.comando;
      prefixo = r.args;
    }
    const args = [...prefixo, ...montarArgs({ mensagem, sessionId, esquema })];
    const exec = await executar({ comando, binario: comando, args, env: ambienteDoMotor(env, extrasAmbiente), cwd });
    const r = interpretarExecucao(exec, esquema);
    if (r.ok && sessionId && r.sessionId !== sessionId) {
      return { ...r, aviso: `session_id devolvido (${r.sessionId}) difere do enviado (${sessionId}); o novo foi gravado` };
    }
    return r;
  }

  return {
    // `projeto` define a fila serial; envios do mesmo projeto nunca se sobrepõem.
    enviar({ projeto = 'padrao', sessionId, mensagem, esquema } = {}) {
      const invalido = validarEnvio({ mensagem });
      if (invalido) return Promise.resolve(invalido);
      const anterior = filas.get(projeto) ?? Promise.resolve();
      const atual = anterior.then(() => rodar({ sessionId, mensagem, esquema }));
      const cauda = atual.catch(() => {});
      filas.set(projeto, cauda);
      cauda.then(() => { if (filas.get(projeto) === cauda) filas.delete(projeto); });
      return atual;
    },
  };
}
