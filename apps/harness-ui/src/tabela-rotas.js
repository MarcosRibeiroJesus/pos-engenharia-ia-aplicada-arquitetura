// Tabela declarativa de rotas HTTP (T081, RNF-103). Cada módulo rotas-*.js exporta `ROTAS` e o
// servidor junta tudo em `TABELA_ROTAS`: o despacho só alcança rota declarada, então a varredura
// de autenticação percorre a mesma lista que o roteador usa (rota nova não escapa do teste).

const escapar = (texto) => texto.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * @param {'GET'|'POST'|'PATCH'|'PUT'|'DELETE'} metodo
 * @param {string} exemplo caminho concreto que casa com o padrão (usado pela varredura)
 * @param {RegExp} [padrao] padrão ancorado; sem ele, o caminho literal do exemplo
 * @returns {Readonly<{ metodo: string, exemplo: string, padrao: RegExp }>}
 */
export function rota(metodo, exemplo, padrao = new RegExp(`^${escapar(exemplo)}$`)) {
  return Object.freeze({ metodo, exemplo, padrao });
}

/** Métodos de leitura; qualquer outro método exige o token da sessão, declarado ou não. */
export const METODOS_LEITURA = Object.freeze(['GET', 'HEAD']);
