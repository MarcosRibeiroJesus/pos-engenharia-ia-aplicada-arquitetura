// Adaptador do Antigravity CLI (`agy -p`). T062 (RF-116, RF-129, RNF-107; risco: `agy -p` travar com saída redirecionada).
// ATENÇÃO: na T011 a conta não era elegível, então só o `auth` é gravação real. O sucesso, a retomada (`--conversation`)
// e o efeito de `--mode plan`/`--sandbox` são HIPÓTESE. Não há flag de negação por comando nem de MCP por execução
// (`sem_flag`): a barreira é o ambiente do filho (RF-129 b), listada no ADR-0007.
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { criarAdaptadorBase } from './base.js';

const RE_COTA = /quota|resource.?exhausted|rate limit|limit (reached|exceeded)/i;
const RE_AUTH = /not eligible|eligibility|verify your account|sign in|not logged in|login|unauthenticated/i;
const TIMEOUT_PADRAO_MS = 600000;
const FOLGA_MS = 15000;

function lerJson(texto) {
  try {
    return JSON.parse(String(texto ?? '').trim());
  } catch {
    return null;
  }
}

export function classificarAntigravity({ codigo, stdout, stderr, timeout } = {}) {
  if (timeout) return { categoria: 'desconhecido', detalhe: 'silêncio acima do timeout' };
  const j = lerJson(stdout);
  if (j && codigo === 0 && j.status !== 'ERROR' && !j.error) {
    return { categoria: 'ok', sessaoId: j.conversation_id, resultado: j.response };
  }
  const texto = `${j?.error ?? ''}\n${stderr ?? ''}`;
  // auth antes de cota: "not eligible" nunca é falta de cota
  if (RE_AUTH.test(texto)) return { categoria: 'auth', detalhe: texto.trim().slice(0, 200) };
  if (RE_COTA.test(texto)) return { categoria: 'cota_esgotada', detalhe: texto.trim().slice(0, 200) };
  return { categoria: 'desconhecido', detalhe: texto.trim().slice(0, 200) };
}

export function montarArgvAntigravity({ prompt, perfil = 'restrito', sessaoId, timeoutMs = TIMEOUT_PADRAO_MS }) {
  const argv = ['--print', prompt, '--output-format', 'json'];
  if (sessaoId) argv.push('--conversation', sessaoId);
  if (perfil === 'amplo') argv.push('--mode', 'accept-edits');
  else argv.push('--mode', 'plan', '--sandbox');
  argv.push('--print-timeout', `${Math.ceil(timeoutMs / 1000)}s`);
  return argv;
}

function carregarPtyReal() {
  return createRequire(import.meta.url)('node-pty');
}

/** Faz o processo do PTY parecer um filho (stdout/stderr, 'close', kill), mantendo o original em `.pty`. */
function filhoDoPty(proc) {
  const f = new EventEmitter();
  f.stdout = new EventEmitter();
  f.stderr = new EventEmitter();
  f.pid = proc.pid;
  f.pty = proc;
  f.kill = () => { proc.kill(); return true; };
  proc.onData((d) => f.stdout.emit('data', d));
  proc.onExit((e) => f.emit('close', e?.exitCode ?? null));
  return f;
}

export function criarAdaptadorAntigravity(deps = {}) {
  const agendar = deps.setTimeout ?? setTimeout;
  const cancelar = deps.clearTimeout ?? clearTimeout;
  const comum = criarAdaptadorBase({ comandoBase: 'agy', montarArgv: montarArgvAntigravity, classificar: classificarAntigravity }, deps);

  function basePty() {
    let pty = deps.pty;
    if (!pty) {
      try {
        pty = (deps.carregarPty ?? carregarPtyReal)();
      } catch (causa) {
        const e = new Error(`transporte PTY indisponível: ${causa.message}`);
        e.codigo = 'pty_indisponivel';
        throw e;
      }
    }
    const spawnPty = (cmd, args, opcoes) => filhoDoPty(pty.spawn(cmd, args, { name: 'xterm-256color', cols: 120, rows: 30, cwd: opcoes.cwd, env: opcoes.env }));
    return criarAdaptadorBase({ comandoBase: 'agy', montarArgv: montarArgvAntigravity, classificar: classificarAntigravity }, { ...deps, spawn: spawnPty });
  }

  async function lancar(metodo, pedido) {
    const base = pedido.transporte === 'pty' ? basePty() : comum;
    const handle = await base[metodo](pedido);
    const timeoutMs = pedido.timeoutMs ?? TIMEOUT_PADRAO_MS;
    let expirou = false;
    const timer = agendar(() => {
      expirou = true;
      handle.filho?.kill?.();
    }, timeoutMs + FOLGA_MS);
    timer?.unref?.();
    handle.timer = timer;
    handle.expirou = () => expirou;
    handle.filho?.once?.('close', () => cancelar(timer));
    return handle;
  }

  return {
    ...comum,
    iniciar: (pedido) => lancar('iniciar', pedido),
    retomar: (pedido) => lancar('retomar', pedido),
    parar: async (handle) => {
      if (handle?.timer) cancelar(handle.timer);
      handle?.filho?.kill?.();
    },
  };
}
