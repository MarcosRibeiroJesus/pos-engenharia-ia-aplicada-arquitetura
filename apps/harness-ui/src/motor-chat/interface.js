// Interface do motor de chat do principal (T050, RF-122).
//
//   enviar({ sessionId?, mensagem, esquema? }) -> Promise<Resposta>
//
// Resposta de sucesso: { ok: true, sessionId, texto, estruturado?, custoUsd? }
// Resposta de erro:    { ok: false, categoria, retentavel, mensagem }
// Os erros são valores (nunca exceção), com categoria e `retentavel` (tarefa 2.2 da prova).
// O motor gravado (testes) e o motor CLI (T051) obedecem a esta mesma forma.

export const CATEGORIAS_ERRO = Object.freeze([
  'validacao',
  'sessao_inexistente',
  'cota_esgotada',
  'autenticacao',
  'fora_do_esquema',
]);

const RETENTAVEL = Object.freeze({
  validacao: false,
  sessao_inexistente: false,
  cota_esgotada: false,
  autenticacao: false,
  fora_do_esquema: true,
});

export function erro(categoria, mensagem) {
  if (!CATEGORIAS_ERRO.includes(categoria)) throw new Error(`categoria de erro desconhecida: ${categoria}`);
  return { ok: false, categoria, retentavel: RETENTAVEL[categoria], mensagem: String(mensagem) };
}

export function validarEnvio({ mensagem } = {}) {
  if (typeof mensagem !== 'string' || mensagem.trim() === '') return erro('validacao', 'a mensagem não pode ser vazia');
  return null;
}

// Validação mínima de JSON Schema (object, required, tipos primitivos das propriedades).
export function conferirEsquema(valor, esquema) {
  if (!esquema) return true;
  if (esquema.type === 'object') {
    if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) return false;
    for (const chave of esquema.required ?? []) if (!(chave in valor)) return false;
    for (const [chave, sub] of Object.entries(esquema.properties ?? {})) {
      if (chave in valor && !conferirEsquema(valor[chave], sub)) return false;
    }
    return true;
  }
  if (esquema.type === 'string') return typeof valor === 'string';
  if (esquema.type === 'number') return typeof valor === 'number';
  if (esquema.type === 'integer') return Number.isInteger(valor);
  if (esquema.type === 'boolean') return typeof valor === 'boolean';
  if (esquema.type === 'array') return Array.isArray(valor);
  return true;
}

const PADRAO_COTA = /usage limit|rate limit|quota|limit reached/i;
const PADRAO_AUTH = /invalid api key|\/login|not logged in|authentication|unauthorized/i;
const PADRAO_SESSAO = /no conversation found|session.*not found/i;

// Interpreta a saída do `claude -p --output-format json` (formato gravado na T011).
export function interpretarSaidaClaude(stdout, codigo, esquema, stderr = '') {
  let obj = null;
  try {
    obj = JSON.parse(String(stdout ?? '').trim());
  } catch {
    obj = null;
  }
  return interpretar(obj, codigo, esquema, stderr);
}

function interpretar(obj, codigo, esquema, stderr = '') {
  const texto = obj && typeof obj.result === 'string' ? obj.result : '';
  const sinal = `${texto}\n${stderr}`;
  if (PADRAO_SESSAO.test(sinal)) return erro('sessao_inexistente', 'a sessão informada não existe');
  if (obj?.is_error || codigo !== 0 || !obj) {
    if (PADRAO_COTA.test(sinal)) return erro('cota_esgotada', texto || 'cota esgotada');
    if (PADRAO_AUTH.test(sinal)) return erro('autenticacao', texto || 'falha de autenticação');
    return erro('fora_do_esquema', texto || 'saída do motor ilegível ou com falha desconhecida');
  }
  const base = { ok: true, sessionId: obj.session_id, texto, custoUsd: obj.total_cost_usd };
  if (!esquema) return base;
  if (!conferirEsquema(obj.structured_output, esquema)) {
    return erro('fora_do_esquema', 'a saída não cumpre o esquema pedido');
  }
  return { ...base, estruturado: obj.structured_output };
}

// Versão com stderr, usada pelos motores (o stderr traz o erro de sessão inexistente).
export function interpretarExecucao({ stdout, stderr, codigo }, esquema) {
  let obj = null;
  try {
    obj = JSON.parse(String(stdout ?? '').trim());
  } catch {
    obj = null;
  }
  return interpretar(obj, codigo, esquema, String(stderr ?? ''));
}
