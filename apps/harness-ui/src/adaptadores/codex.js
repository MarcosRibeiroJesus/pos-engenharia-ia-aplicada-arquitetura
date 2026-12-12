// Adaptador do Codex CLI (`codex exec`). T061 (RF-116, RF-129, RNF-107).
// ATENÇÃO: o `codex` não estava instalado na T011 (specs/.../flags-confirmadas.md). Tudo aqui vem da spec e das
// fixtures SINTÉTICAS; as flags de sandbox são HIPÓTESE (`nao_verificado`) até o dono instalar o CLI e a T011 ser repetida.
// Sem flag de lista de negação por comando: a barreira é o ambiente do filho (RF-129 b) mais o sandbox.
import { criarAdaptadorBase } from './base.js';

const RE_COTA = /usage limit|hit your .*limit|quota|rate limit/i;
const RE_AUTH = /not logged in|codex login|invalid api key|incorrect api key|unauthorized|authentication (failed|error)|401/i;

/** JSON Lines: ignora linhas que não são JSON (ruído de log). */
export function lerEventos(stdout) {
  const eventos = [];
  for (const linha of String(stdout ?? '').split('\n')) {
    const t = linha.trim();
    if (!t.startsWith('{')) continue;
    try {
      eventos.push(JSON.parse(t));
    } catch {
      // linha truncada: ignora
    }
  }
  return eventos;
}

export function classificarCodex({ codigo, stdout, stderr, timeout } = {}) {
  if (timeout) return { categoria: 'desconhecido', detalhe: 'silêncio acima do timeout' };
  const eventos = lerEventos(stdout);
  const erros = eventos.filter((e) => e.type === 'error' || e.type === 'turn.failed');
  const concluido = eventos.some((e) => e.type === 'turn.completed');
  if (codigo === 0 && concluido && erros.length === 0) {
    const inicio = eventos.find((e) => e.type === 'thread.started');
    const msgs = eventos.filter((e) => e.type === 'item.completed' && e.item?.type === 'agent_message');
    return { categoria: 'ok', sessaoId: inicio?.thread_id, resultado: msgs.at(-1)?.item?.text };
  }
  const texto = `${erros.map((e) => e.message ?? e.error?.message ?? '').join('\n')}\n${stderr ?? ''}`;
  if (RE_COTA.test(texto)) return { categoria: 'cota_esgotada', detalhe: texto.trim().slice(0, 200) };
  if (RE_AUTH.test(texto)) return { categoria: 'auth', detalhe: texto.trim().slice(0, 200) };
  return { categoria: 'desconhecido', detalhe: texto.trim().slice(0, 200) };
}

// Hipótese (nao_verificado): restrito = escrita só no workspace, sem rede; amplo = sandbox aberto, só quando pedido.
export function montarArgvCodex({ prompt, perfil = 'restrito', sessaoId }) {
  const sandbox = perfil === 'amplo' ? 'danger-full-access' : 'workspace-write';
  const flags = ['--json', '--sandbox', sandbox];
  return sessaoId ? ['exec', 'resume', ...flags, sessaoId, prompt] : ['exec', ...flags, prompt];
}

export function criarAdaptadorCodex(deps = {}) {
  return criarAdaptadorBase({ comandoBase: 'codex', montarArgv: montarArgvCodex, classificar: classificarCodex }, deps);
}
