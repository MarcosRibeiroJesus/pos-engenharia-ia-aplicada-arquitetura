// Detector de segredos de `.harness/` (RNF-101, Art. IV, ADR-0004 item 4).
//
// Toda escrita em `.harness/` passa por aqui ANTES de tocar o disco. Um achado
// recusa a escrita inteira com o erro estruturado `segredo_detectado`
// (não retentável). Achados e erros citam o padrão, o campo e a posição,
// nunca o valor.
//
// As expressões abaixo descrevem só o formato; não há exemplo real de segredo
// neste arquivo (os exemplos sintéticos são montados em tempo de teste).
//
// Limites conhecidos (ADR-0004, Consequências): detecção por padrão tem falsos
// negativos (segredo sem prefixo reconhecível fora de campo nomeado) e falsos
// positivos (chave de exemplo da documentação AWS; campo cujo nome contém
// "token" com texto não secreto). A escolha é recusar a mais: custa uma edição,
// enquanto gravar a menos vaza o segredo num repositório versionado.

const TRACO5 = '-{5}';
// Fronteiras: o token não pode estar colado a outro caractere do mesmo alfabeto.
const ANTES = '(?<![A-Za-z0-9_-])';
const DEPOIS = '(?![A-Za-z0-9_-])';

/** Tabela de padrões. `id` aparece no erro; `regex` é aplicada ao texto bruto. */
export const PADROES = Object.freeze([
  {
    id: 'anthropic',
    descricao: 'chave de API da Anthropic (sk-ant-...)',
    regex: new RegExp(`${ANTES}sk-ant-[A-Za-z0-9]+-[A-Za-z0-9_-]{20,}`, 'g'),
  },
  {
    id: 'openai',
    descricao: 'chave de API da OpenAI (sk-..., sk-proj-..., sk-svcacct-...)',
    regex: new RegExp(`${ANTES}sk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}`, 'g'),
  },
  {
    id: 'google',
    descricao: 'chave de API do Google (AIza...)',
    regex: new RegExp(`${ANTES}AIza[0-9A-Za-z_-]{35}${DEPOIS}`, 'g'),
  },
  {
    id: 'github-classico',
    descricao: 'token clássico do GitHub (ghp_)',
    regex: /(?<![A-Za-z0-9_])ghp_[A-Za-z0-9]{36,}/g,
  },
  {
    id: 'github-oauth',
    descricao: 'token OAuth do GitHub (gho_)',
    regex: /(?<![A-Za-z0-9_])gho_[A-Za-z0-9]{36,}/g,
  },
  {
    id: 'github-app',
    descricao: 'token de app do GitHub (ghu_, ghs_, ghr_)',
    regex: /(?<![A-Za-z0-9_])gh[usr]_[A-Za-z0-9]{36,}/g,
  },
  {
    id: 'github-fine-grained',
    descricao: 'token fine-grained do GitHub (github_pat_)',
    regex: /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{50,}/g,
  },
  {
    id: 'aws-chave-acesso',
    descricao: 'id de chave de acesso da AWS (AKIA, ASIA, ...)',
    regex: /(?<![A-Z0-9])(?:AKIA|ASIA|ABIA|ACCA|A3T[A-Z0-9])[A-Z0-9]{16}(?![A-Z0-9])/g,
  },
  {
    id: 'pem-chave-privada',
    descricao: 'bloco PEM de chave privada',
    regex: new RegExp(`${TRACO5}BEGIN[A-Z0-9 ]* PRIVATE KEY(?: BLOCK)?${TRACO5}`, 'g'),
  },
  {
    id: 'campo-json-nomeado',
    descricao: 'campo JSON com nome de credencial e valor que não é referência env:/cofre:',
    regex: null, // tratado por `campoSensivel` e `valorLiteral`
  },
]);

const NOMES_SENSIVEIS = ['token', 'secret', 'senha', 'password', 'apikey'];
const REFERENCIA_ENV = /^env:[A-Za-z_][A-Za-z0-9_]*$/;
const REFERENCIA_COFRE = /^cofre:\S/;

function campoSensivel(nome) {
  const normal = String(nome).toLowerCase().replace(/[_\-\s]/g, '');
  return NOMES_SENSIVEIS.some((n) => normal.includes(n));
}

// Valor que ocupa o lugar de um segredo: texto não vazio que não é referência.
// Números (contagem de tokens), booleanos, null e texto só com dígitos não contam.
function valorLiteral(valor) {
  if (typeof valor !== 'string') return false;
  const v = valor.trim();
  if (v === '' || /^\d+$/.test(v)) return false;
  return !(REFERENCIA_ENV.test(v) || REFERENCIA_COFRE.test(v));
}

function paraTexto(conteudo) {
  if (typeof conteudo === 'string') return { texto: conteudo, objeto: undefined };
  if (conteudo instanceof Uint8Array) return { texto: Buffer.from(conteudo).toString('utf8'), objeto: undefined };
  if (conteudo !== null && typeof conteudo === 'object') {
    return { texto: JSON.stringify(conteudo), objeto: conteudo };
  }
  return { texto: String(conteudo ?? ''), objeto: undefined };
}

function camposEmObjeto(raiz, texto) {
  const achados = [];
  const visitar = (no, caminho) => {
    if (Array.isArray(no)) {
      no.forEach((item, i) => visitar(item, `${caminho}[${i}]`));
      return;
    }
    if (no === null || typeof no !== 'object') return;
    for (const [chave, valor] of Object.entries(no)) {
      const campo = caminho ? `${caminho}.${chave}` : chave;
      if (campoSensivel(chave) && valorLiteral(valor)) {
        const posicao = texto.indexOf(JSON.stringify(chave));
        achados.push({ padrao: 'campo-json-nomeado', campo, posicao: Math.max(posicao, 0) });
      }
      visitar(valor, campo);
    }
  };
  visitar(raiz, '');
  return achados;
}

// Para conteúdo que não é um JSON único (JSONL, Markdown com trecho JSON):
// procura pares "chave": "valor" no texto. Linear (alternativas disjuntas).
const PAR_JSON = /"((?:[^"\\\n]|\\.)*)"\s*:\s*"((?:[^"\\\n]|\\.)*)"/g;

function decodificar(literal) {
  try {
    return JSON.parse(`"${literal}"`);
  } catch {
    return literal;
  }
}

function camposEmTexto(texto) {
  const achados = [];
  for (const m of texto.matchAll(PAR_JSON)) {
    const chave = decodificar(m[1]);
    if (campoSensivel(chave) && valorLiteral(decodificar(m[2]))) {
      achados.push({ padrao: 'campo-json-nomeado', campo: chave, posicao: m.index });
    }
  }
  return achados;
}

/**
 * Procura segredos no conteúdo a ser gravado.
 * @param {string|Buffer|Uint8Array|object} conteudo
 * @param {{ caminho?: string }} [opcoes] reservado para mensagens; não muda a detecção
 * @returns {{ padrao: string, campo?: string, posicao: number }[]} sem o valor
 */
export function detectarSegredos(conteudo, _opcoes = {}) {
  const { texto, objeto } = paraTexto(conteudo);
  const achados = [];
  for (const p of PADROES) {
    if (!p.regex) continue;
    for (const m of texto.matchAll(p.regex)) achados.push({ padrao: p.id, posicao: m.index });
  }

  let raiz = objeto;
  if (raiz === undefined) {
    try {
      raiz = JSON.parse(texto);
    } catch {
      raiz = undefined;
    }
  }
  const campos = raiz !== undefined && raiz !== null && typeof raiz === 'object'
    ? camposEmObjeto(raiz, texto)
    : camposEmTexto(texto);
  achados.push(...campos);
  return achados.sort((a, b) => a.posicao - b.posicao);
}

/** Erro estruturado (plan.md, rotas): `segredo_detectado`, não retentável. */
export class ErroSegredo extends Error {
  constructor(achados, caminho) {
    const padroes = [...new Set(achados.map((a) => a.padrao))];
    const campos = [...new Set(achados.filter((a) => a.campo).map((a) => a.campo))];
    const onde = caminho ? ` em ${caminho}` : '';
    super(
      `Escrita recusada${onde}: segredo detectado (padrões: ${padroes.join(', ')}`
      + `${campos.length ? `; campos: ${campos.join(', ')}` : ''}). Nada foi gravado. `
      + 'Registre só onde o segredo fica, por exemplo "env:NOME_DA_VARIAVEL" '
      + 'ou "cofre:descrição no gerenciador de senhas".',
    );
    this.name = 'ErroSegredo';
    this.codigo = 'segredo_detectado';
    this.categoria = 'segredo';
    this.retentavel = false;
    this.caminho = caminho;
    this.detalhes = achados.map(({ padrao, campo, posicao }) => (campo ? { padrao, campo, posicao } : { padrao, posicao }));
  }

  /** Corpo de resposta HTTP no formato `{ erro, codigo, retentavel, detalhes }`. */
  paraResposta() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel, detalhes: this.detalhes };
  }
}

/** Lança `ErroSegredo` se houver achado; senão devolve o conteúdo intacto. */
export function garantirSemSegredo(conteudo, { caminho } = {}) {
  const achados = detectarSegredos(conteudo, { caminho });
  if (achados.length) throw new ErroSegredo(achados, caminho);
  return conteudo;
}

/**
 * Porta de escrita protegida: o detector roda antes e `escrever` só é chamada
 * com conteúdo limpo. A integração com lock e escrita atômica é do `index.js`.
 */
export function escreverSemSegredo(conteudo, { caminho, escrever } = {}) {
  if (typeof escrever !== 'function') throw new TypeError('escreverSemSegredo exige a função `escrever`');
  garantirSemSegredo(conteudo, { caminho });
  return escrever(conteudo);
}
