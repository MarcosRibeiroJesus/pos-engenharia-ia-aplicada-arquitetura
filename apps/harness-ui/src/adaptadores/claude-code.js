// Adaptador do Claude Code (`claude -p`). Flags confirmadas na T011 (specs/.../flags-confirmadas.md, claude 2.1.346).
import { criarAdaptadorBase } from './base.js';

const PERMITIDAS_GIT = ['status', 'diff', 'log', 'show', 'add', 'commit', 'restore', 'switch'].map((s) => `Bash(git ${s}:*)`);
const NEGADAS_RESTRITO = ['Bash(git push:*)', 'Bash(git remote:*)', 'Bash(gh:*)', 'Bash(env:*)', 'Bash(ssh:*)'];
const FERRAMENTAS_AMPLO = 'Bash,Edit,Write,Read,Grep,Glob';

const RE_COTA = /usage limit reached|limit reached/i;
const RE_AUTH = /not logged in|please run \/login|invalid api key|authentication (failed|error)|oauth token/i;

function lerJson(texto) {
  try {
    return JSON.parse(String(texto ?? '').trim());
  } catch {
    return null;
  }
}

// Gravado em fixtures/cli/claude: sucesso = is_error false com código 0; cota e auth chegam como
// is_error true com a mensagem em `result` (as duas fixtures são sintéticas: lacuna da T011).
export function classificarClaude({ codigo, stdout, stderr, timeout } = {}) {
  if (timeout) return { categoria: 'desconhecido', detalhe: 'silêncio acima do timeout' };
  const j = lerJson(stdout);
  if (j && j.is_error === false && codigo === 0) return { categoria: 'ok', sessaoId: j.session_id, resultado: j.result };
  const texto = `${j?.result ?? ''}\n${stderr ?? ''}`;
  if (RE_COTA.test(texto)) return { categoria: 'cota_esgotada', detalhe: j?.result ?? null };
  if (RE_AUTH.test(texto)) return { categoria: 'auth', detalhe: j?.result ?? null };
  return { categoria: 'desconhecido', detalhe: texto.trim().slice(0, 200) };
}

export function montarArgvClaude({ prompt, perfil = 'restrito', sessaoId, schema, comandosTeste = [] }) {
  const argv = ['-p', prompt];
  if (sessaoId) argv.push('--resume', sessaoId);
  argv.push('--output-format', 'json');
  if (schema) argv.push('--json-schema', typeof schema === 'string' ? schema : JSON.stringify(schema));
  if (perfil === 'amplo') {
    argv.push('--permission-mode', 'acceptEdits', '--tools', 'default', '--allowedTools', FERRAMENTAS_AMPLO);
    return argv;
  }
  const permitidas = [...PERMITIDAS_GIT, ...comandosTeste.map((c) => `Bash(${c}:*)`), 'Edit', 'Write', 'Read', 'Grep', 'Glob'];
  argv.push(
    '--strict-mcp-config',
    '--tools', 'Bash,Edit,Write,Read,Grep,Glob',
    '--allowedTools', permitidas.join(','),
    '--permission-mode', 'dontAsk',
    '--disallowedTools', NEGADAS_RESTRITO.join(','),
  );
  return argv;
}

export function criarAdaptadorClaude(deps = {}) {
  return criarAdaptadorBase({ comandoBase: 'claude', montarArgv: montarArgvClaude, classificar: classificarClaude }, deps);
}
