// Regra de só acréscimo de `auditoria/trocas.jsonl` (RNF-106), compartilhada pelo store e por
// `auditoria.js`. Função pura e sem import de domínio: o store a usa sem criar ciclo.

export const CAMINHO_AUDITORIA = 'auditoria/trocas.jsonl';

const paraBuffer = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(String(v ?? ''), 'utf8'));

/**
 * true quando `novo` estende `atual` byte a byte sem alterar nenhuma linha existente.
 * Se a última linha de `atual` não termina em quebra, o trecho novo precisa começar por uma quebra
 * (senão emendaria, ou seja, reescreveria a última linha).
 * @param {string|Buffer|null} atual conteúdo no disco (`null` = arquivo ausente)
 * @param {string|Buffer} novo
 */
export function estendeSoAcrescimo(atual, novo) {
  const a = paraBuffer(atual);
  const n = paraBuffer(novo);
  if (n.length < a.length || !n.subarray(0, a.length).equals(a)) return false;
  if (a.length === 0 || n.length === a.length || a[a.length - 1] === 0x0a) return true;
  return n[a.length] === 0x0a || (n[a.length] === 0x0d && n[a.length + 1] === 0x0a);
}

export const MENSAGEM_SO_ACRESCIMO = `${CAMINHO_AUDITORIA} é só de acréscimo: reescrever ou apagar linhas é recusado`;
