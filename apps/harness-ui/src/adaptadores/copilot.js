// Adaptador do GitHub Copilot CLI (`copilot -p`). T063 (RF-116, RF-129, RNF-107, D-089). Flags confirmadas na T011
// (copilot 1.0.116, gravação real em fixtures/cli/copilot/ok.json): -p, --output-format json (JSON Lines), --no-ask-user,
// --disable-builtin-mcps, --deny-tool "shell(...)". Só pelo --help/`copilot help permissions` (efeito não exercitado):
// --allow-tool, --allow-all-tools, --resume=<id>. Em `-p`, pedido sem regra de permissão é negado, então o perfil restrito
// usa --allow-tool escopado e nunca --allow-all-tools (divergência 4 da T011).
import { criarAdaptadorBase } from './base.js';

const SUBCOMANDOS_GIT = ['status', 'diff', 'log', 'show', 'add', 'commit', 'restore', 'switch'];
const NEGADAS = ['shell(git push)', 'shell(git remote)', 'shell(gh)', 'shell(env)', 'shell(ssh)'];

const RE_COTA = /premium request limit|rate limit|quota|usage limit/i;
const RE_AUTH = /authentication required|copilot login|not (logged|signed) in|unauthorized|bad credentials|\b401\b/i;

function lerEventos(stdout) {
  const eventos = [];
  for (const linha of String(stdout ?? '').split('\n')) {
    const t = linha.trim();
    if (!t.startsWith('{')) continue;
    try {
      eventos.push(JSON.parse(t));
    } catch {
      // linha truncada
    }
  }
  return eventos;
}

export function classificarCopilot({ codigo, stdout, stderr, timeout } = {}) {
  if (timeout) return { categoria: 'desconhecido', detalhe: 'silêncio acima do timeout' };
  const eventos = lerEventos(stdout);
  const final = eventos.find((e) => e.type === 'result');
  if (codigo === 0 && final && final.exitCode === 0) {
    const msgs = eventos.filter((e) => e.type === 'assistant.message');
    return { categoria: 'ok', sessaoId: final.sessionId, resultado: msgs.at(-1)?.data?.content };
  }
  const texto = String(stderr ?? '');
  if (RE_COTA.test(texto)) return { categoria: 'cota_esgotada', detalhe: texto.trim().slice(0, 200) };
  if (RE_AUTH.test(texto)) return { categoria: 'auth', detalhe: texto.trim().slice(0, 200) };
  return { categoria: 'desconhecido', detalhe: texto.trim().slice(0, 200) };
}

export function montarArgvCopilot({ prompt, perfil = 'restrito', sessaoId, comandosTeste = [] }) {
  // O prompt logo depois de -p: as flags --allow-tool e --deny-tool são variádicas e engoliriam um posicional.
  const argv = ['-p', prompt, '--output-format', 'json', '--no-ask-user', '--disable-builtin-mcps', '--no-auto-update'];
  if (sessaoId) argv.push(`--resume=${sessaoId}`);
  if (perfil === 'amplo') argv.push('--allow-all-tools');
  else argv.push('--allow-tool', ...SUBCOMANDOS_GIT.map((s) => `shell(git ${s})`), ...comandosTeste.map((c) => `shell(${c})`), 'write');
  argv.push('--deny-tool', ...NEGADAS);
  return argv;
}

export function criarAdaptadorCopilot(deps = {}) {
  return criarAdaptadorBase({ comandoBase: 'copilot', montarArgv: montarArgvCopilot, classificar: classificarCopilot }, deps);
}
