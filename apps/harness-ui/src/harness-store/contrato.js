// Contrato de `.harness/` (spec, seção "Contrato de `.harness/`"; plan, harness-store).
// Esquemas em ./esquemas/*.json (JSON Schema 2020-12, subconjunto) e um validador
// próprio, sem dependência de runtime. Todo problema vira um desvio
// `{ arquivo, campo, regra }` (RF-108); erro de programação (esquema desconhecido,
// palavra-chave não suportada) lança exceção.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR_ESQUEMAS = join(dirname(fileURLToPath(import.meta.url)), 'esquemas');

export const NOMES_ESQUEMAS = Object.freeze([
  'aprovacao', 'comum', 'config', 'fato', 'grill-item', 'principal-grill', 'principal-revisao',
  'principal-tarefas', 'principal-validacao', 'revisao', 'tarefa', 'troca',
]);

// Palavras-chave que o validador entende. Esquema com outra palavra-chave é recusado
// ao carregar, para que nenhuma regra escrita no esquema seja ignorada em silêncio.
const PALAVRAS = new Set([
  '$schema', '$id', 'title', 'description', '$defs', '$ref', 'type', 'const', 'enum', 'required',
  'properties', 'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems', 'minLength',
  'maxLength', 'pattern', 'format', 'minimum', 'anyOf', 'allOf', 'if', 'then', 'else', 'not',
]);

const FORMATOS = {
  'data-iso': (v) => /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(v)
    && !Number.isNaN(Date.parse(v.length === 10 ? `${v}T00:00:00Z` : v)),
};

const cache = new Map();

function conferirPalavras(no, onde) {
  if (typeof no === 'boolean') return;
  if (!no || typeof no !== 'object' || Array.isArray(no)) throw new Error(`esquema inválido em ${onde}`);
  for (const [k, v] of Object.entries(no)) {
    if (!PALAVRAS.has(k)) throw new Error(`palavra-chave não suportada "${k}" em ${onde}`);
    if (k === '$defs' || k === 'properties') {
      for (const [n, s] of Object.entries(v)) conferirPalavras(s, `${onde}/${k}/${n}`);
    } else if (k === 'anyOf' || k === 'allOf') {
      v.forEach((s, i) => conferirPalavras(s, `${onde}/${k}/${i}`));
    } else if (['additionalProperties', 'items', 'if', 'then', 'else', 'not'].includes(k)) {
      conferirPalavras(v, `${onde}/${k}`);
    }
  }
}

export function carregarEsquema(nome) {
  if (!NOMES_ESQUEMAS.includes(nome)) throw new Error(`esquema desconhecido: ${nome}`);
  if (!cache.has(nome)) {
    const esquema = JSON.parse(readFileSync(join(DIR_ESQUEMAS, `${nome}.json`), 'utf8'));
    conferirPalavras(esquema, nome);
    cache.set(nome, esquema);
  }
  return cache.get(nome);
}

function resolverPonteiro(doc, ponteiro, ref) {
  let no = doc;
  for (const parte of ponteiro.split('/').filter(Boolean)) {
    const chave = parte.replace(/~1/g, '/').replace(/~0/g, '~');
    if (no === null || typeof no !== 'object' || !(chave in no)) throw new Error(`$ref inválido: ${ref}`);
    no = no[chave];
  }
  return no;
}

// "outro.json#/ponteiro" ou "#/ponteiro" (relativo ao documento atual).
function resolverRef(ref, raiz) {
  const [arquivo, ponteiro = ''] = ref.split('#');
  const doc = arquivo ? carregarEsquema(arquivo.replace(/\.json$/, '')) : raiz;
  return { esquema: resolverPonteiro(doc, ponteiro, ref), raiz: doc };
}

function ordenado(v) {
  if (Array.isArray(v)) return v.map(ordenado);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenado(v[k])]));
  return v;
}
const igual = (a, b) => JSON.stringify(ordenado(a)) === JSON.stringify(ordenado(b));

function tipoDe(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function casaTipo(tipo, v) {
  switch (tipo) {
    case 'integer': return Number.isInteger(v);
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'object': return tipoDe(v) === 'object';
    default: return tipoDe(v) === tipo;
  }
}

const filho = (base, chave) => (base ? `${base}.${chave}` : chave);
const indice = (base, i) => `${base}[${i}]`;

function validarNo(esquema, valor, campo, raiz, saida) {
  const add = (regra, c = campo) => saida.push({ campo: c, regra });
  if (esquema === true) return;
  if (esquema === false) { add('nao_permitido'); return; }

  if (esquema.$ref) {
    const r = resolverRef(esquema.$ref, raiz);
    validarNo(r.esquema, valor, campo, r.raiz, saida);
  }

  if (esquema.type !== undefined) {
    const tipos = Array.isArray(esquema.type) ? esquema.type : [esquema.type];
    if (!tipos.some((t) => casaTipo(t, valor))) { add(`tipo:${tipos.join('|')}`); return; }
  }
  if ('const' in esquema && !igual(esquema.const, valor)) add(`const:${JSON.stringify(esquema.const)}`);
  if (esquema.enum && !esquema.enum.some((e) => igual(e, valor))) add('enum');

  if (tipoDe(valor) === 'object') {
    for (const r of esquema.required ?? []) if (!(r in valor)) add('obrigatorio', filho(campo, r));
    const props = esquema.properties ?? {};
    for (const [k, v] of Object.entries(valor)) {
      if (k in props) validarNo(props[k], v, filho(campo, k), raiz, saida);
      else if (esquema.additionalProperties !== undefined) validarNo(esquema.additionalProperties, v, filho(campo, k), raiz, saida);
    }
  }

  if (Array.isArray(valor)) {
    if (esquema.minItems !== undefined && valor.length < esquema.minItems) add(`min_itens:${esquema.minItems}`);
    if (esquema.maxItems !== undefined && valor.length > esquema.maxItems) add(`max_itens:${esquema.maxItems}`);
    if (esquema.uniqueItems && valor.some((v, i) => valor.findIndex((w) => igual(v, w)) !== i)) add('itens_unicos');
    if (esquema.items !== undefined) valor.forEach((v, i) => validarNo(esquema.items, v, indice(campo, i), raiz, saida));
  }

  if (typeof valor === 'string') {
    const tam = [...valor].length;
    if (esquema.minLength !== undefined && tam < esquema.minLength) add(`min_tamanho:${esquema.minLength}`);
    if (esquema.maxLength !== undefined && tam > esquema.maxLength) add(`max_tamanho:${esquema.maxLength}`);
    if (esquema.pattern !== undefined && !new RegExp(esquema.pattern, 'u').test(valor)) add(`padrao:${esquema.pattern}`);
    if (esquema.format !== undefined) {
      const f = FORMATOS[esquema.format];
      if (!f) throw new Error(`formato não suportado: ${esquema.format}`);
      if (!f(valor)) add(`formato:${esquema.format}`);
    }
  }

  if (typeof valor === 'number' && esquema.minimum !== undefined && valor < esquema.minimum) add(`minimo:${esquema.minimum}`);

  if (esquema.anyOf && !esquema.anyOf.some((s) => passa(s, valor, raiz))) add('nenhuma_alternativa');
  for (const s of esquema.allOf ?? []) validarNo(s, valor, campo, raiz, saida);
  if (esquema.not !== undefined && passa(esquema.not, valor, raiz)) add('nao');
  if (esquema.if !== undefined) {
    const ramo = passa(esquema.if, valor, raiz) ? esquema.then : esquema.else;
    if (ramo !== undefined) validarNo(ramo, valor, campo, raiz, saida);
  }
}

function passa(esquema, valor, raiz) {
  const s = [];
  validarNo(esquema, valor, '', raiz, s);
  return s.length === 0;
}

/**
 * Valida `valor` contra um esquema do contrato.
 * @param {string} alvo nome do esquema (`tarefa`) ou nome com ponteiro (`principal-tarefas#/$defs/proposta`)
 * @returns {{arquivo: string, campo: string, regra: string}[]} desvios; vazio = válido
 */
export function validar(alvo, valor, { arquivo } = {}) {
  const [nome, ponteiro] = alvo.split('#');
  const raiz = carregarEsquema(nome);
  const esquema = ponteiro ? resolverPonteiro(raiz, ponteiro, alvo) : raiz;
  const saida = [];
  validarNo(esquema, valor, '', raiz, saida);
  return saida.map((d) => ({ arquivo: arquivo ?? nome, campo: d.campo, regra: d.regra }));
}

/** Config (RF-123): esquema + regras entre campos (fallback é permutação; papéis usam agentes declarados). */
export function validarConfig(valor, arquivo = 'config.json') {
  const desvios = validar('config', valor, { arquivo });
  if (tipoDe(valor) !== 'object') return desvios;
  const agentes = Array.isArray(valor.agentes) ? valor.agentes : null;
  if (agentes) {
    const fb = valor.fallback;
    if (Array.isArray(fb) && (fb.length !== agentes.length || !agentes.every((a) => fb.includes(a)))) {
      desvios.push({ arquivo, campo: 'fallback', regra: 'permutacao_de_agentes' });
    }
    const papeis = tipoDe(valor.papeis) === 'object' ? valor.papeis : {};
    if (tipoDe(papeis.principal) === 'object' && typeof papeis.principal.agente === 'string'
      && !agentes.includes(papeis.principal.agente)) {
      desvios.push({ arquivo, campo: 'papeis.principal.agente', regra: 'agente_nao_declarado' });
    }
    if (Array.isArray(papeis.execucao)) {
      papeis.execucao.forEach((p, i) => {
        if (p && typeof p.agente === 'string' && !agentes.includes(p.agente)) {
          desvios.push({ arquivo, campo: `papeis.execucao[${i}].agente`, regra: 'agente_nao_declarado' });
        }
      });
    }
  }
  return desvios;
}

export function validarTarefa(valor, arquivo = `tasks/${valor?.id ?? '?'}.json`) {
  return validar('tarefa', valor, { arquivo });
}

export function validarLinhaAuditoria(valor, arquivo = 'auditoria/trocas.jsonl') {
  return validar('troca', valor, { arquivo });
}

/**
 * Propostas de tarefas do principal (RF-117): o envelope inválido recusa tudo (índice -1);
 * senão cada proposta é validada sozinha e as inválidas voltam com o índice e os erros.
 */
export function validarPropostas(saida) {
  const envelope = validar('principal-tarefas', saida, { arquivo: 'propostas' })
    .filter((d) => !d.campo.startsWith('tarefas['));
  if (envelope.length) return { validas: [], recusadas: [{ indice: -1, erros: envelope }] };
  const validas = [];
  const recusadas = [];
  saida.tarefas.forEach((p, i) => {
    const erros = validar('principal-tarefas#/$defs/proposta', p, { arquivo: 'propostas' });
    if (erros.length) recusadas.push({ indice: i, erros });
    else validas.push(p);
  });
  return { validas, recusadas };
}

/**
 * Caminhos de chaves repetidas num texto JSON. `JSON.parse` fica com a última e esconde,
 * por exemplo, um segundo `principal` na config (RF-123).
 */
export function chavesDuplicadas(texto) {
  const pilha = [];
  const achados = [];
  const caminhoDoValor = () => {
    const topo = pilha.at(-1);
    if (!topo) return '';
    return topo.tipo === 'obj' ? filho(topo.caminho, topo.chave) : indice(topo.caminho, topo.i);
  };
  for (let p = 0; p < texto.length; p += 1) {
    const ch = texto[p];
    if (ch === '"') {
      let s = '';
      for (p += 1; p < texto.length && texto[p] !== '"'; p += 1) {
        if (texto[p] === '\\') { s += texto[p] + texto[p + 1]; p += 1; } else s += texto[p];
      }
      const topo = pilha.at(-1);
      if (topo?.tipo === 'obj' && topo.esperaChave) {
        let chave = s;
        try { chave = JSON.parse(`"${s}"`); } catch { /* mantém o texto cru */ }
        if (topo.chaves.has(chave)) achados.push(filho(topo.caminho, chave));
        topo.chaves.add(chave);
        topo.chave = chave;
        topo.esperaChave = false;
      }
    } else if (ch === '{') {
      pilha.push({ tipo: 'obj', caminho: caminhoDoValor(), chaves: new Set(), chave: '', esperaChave: true });
    } else if (ch === '[') {
      pilha.push({ tipo: 'arr', caminho: caminhoDoValor(), i: 0 });
    } else if (ch === '}' || ch === ']') {
      pilha.pop();
    } else if (ch === ',') {
      const topo = pilha.at(-1);
      if (topo?.tipo === 'obj') topo.esperaChave = true;
      else if (topo?.tipo === 'arr') topo.i += 1;
    }
  }
  return achados;
}

function lerJson(texto, arquivo) {
  try {
    const valor = JSON.parse(texto);
    const dup = chavesDuplicadas(texto).map((campo) => ({ arquivo, campo, regra: 'chave_duplicada' }));
    return { valor, desvios: dup };
  } catch {
    return { valor: undefined, desvios: [{ arquivo, campo: '', regra: 'json_invalido' }] };
  }
}

const normalizarLinhas = (t) => String(t).replace(/\r\n?/g, '\n');

/** Cabeçalho `chave: valor` (sem aninhamento) até a primeira linha em branco; o resto é o corpo. */
export function parseCabecalho(texto) {
  const linhas = normalizarLinhas(texto).split('\n');
  const campos = {};
  const desvios = [];
  let i = 0;
  for (; i < linhas.length && linhas[i].trim() !== ''; i += 1) {
    const m = /^([a-z_]+):[ \t]*(.*)$/.exec(linhas[i]);
    if (!m) { desvios.push({ campo: `linha ${i + 1}`, regra: 'linha_de_cabecalho_invalida' }); continue; }
    const [, chave, valor] = m;
    if (chave in campos) { desvios.push({ campo: chave, regra: 'chave_duplicada' }); continue; }
    campos[chave] = valor.trim();
  }
  return { campos, corpo: linhas.slice(i + 1).join('\n'), desvios };
}

const RE_SLUG = /^[a-z0-9-]{3,60}$/;

/** Fato de memória (RF-107, RNF-108): cabeçalho válido, com `fonte` e `data`. */
export function validarFato(texto, { slug, arquivo = `memory/${slug}.md` } = {}) {
  const { campos, desvios } = parseCabecalho(texto);
  const saida = desvios.map((d) => ({ arquivo, ...d }));
  saida.push(...validar('fato', campos, { arquivo }));
  if (campos.substitui && campos.substitui === slug) saida.push({ arquivo, campo: 'substitui', regra: 'diferente_do_proprio_slug' });
  return saida;
}

export const SECOES_HANDOFF = Object.freeze([
  'Projeto e branch', 'Tarefa', 'De', 'Para', 'Motivo', 'Feito e testado', 'Falta', 'Arquivos tocados',
  'Comandos de teste e último resultado', 'Decisões aplicadas', 'Perguntas abertas', 'Data',
]);
export const MOTIVOS_HANDOFF = Object.freeze(['cota_esgotada', 'redirecionamento', 'manual', 'fim_de_sessao']);
const MAX_LINHAS_HANDOFF = 200;

/** Seções `## Nome` do handoff: obrigatórias, na ordem, motivo no enum e no máximo 200 linhas (RNF-109). */
export function parseHandoff(texto, arquivo = 'handoff.md') {
  const linhas = normalizarLinhas(texto).replace(/\n$/, '').split('\n');
  const secoes = {};
  const ordem = [];
  let atual = null;
  for (const l of linhas) {
    const m = /^##[ \t]+(.+?)[ \t]*$/.exec(l);
    if (m) {
      atual = m[1];
      if (!(atual in secoes)) { secoes[atual] = []; ordem.push(atual); }
    } else if (atual) secoes[atual].push(l);
  }
  for (const k of Object.keys(secoes)) secoes[k] = secoes[k].join('\n').trim();

  const desvios = [];
  if (linhas.length > MAX_LINHAS_HANDOFF) desvios.push({ arquivo, campo: '', regra: `max_${MAX_LINHAS_HANDOFF}_linhas` });
  for (const s of SECOES_HANDOFF) if (!(s in secoes)) desvios.push({ arquivo, campo: s, regra: 'secao_obrigatoria' });
  let ultima = -1;
  for (const s of ordem) {
    const pos = SECOES_HANDOFF.indexOf(s);
    if (pos < 0) continue;
    if (pos < ultima) desvios.push({ arquivo, campo: s, regra: 'ordem_das_secoes' });
    else ultima = pos;
  }
  if ('Motivo' in secoes) {
    const motivo = secoes.Motivo.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
    if (!MOTIVOS_HANDOFF.includes(motivo)) desvios.push({ arquivo, campo: 'Motivo', regra: 'enum' });
  }
  return { secoes, desvios };
}

// Arquivos internos do harness-store: existem em `.harness/` mas não são conteúdo do contrato
// e nunca passam pela API de escrita (o `.gitignore` do contrato os exclui).
export function ehInterno(caminho) {
  const p = String(caminho).replace(/\\/g, '/');
  return p === '.lock' || p.startsWith('tmp/');
}

const TEXTO_LIVRE = new Set(['.gitignore', 'memory/INDEX.md', 'tasks/INDEX.md', 'plan/spec.md', 'plan/plan.md', 'plan/grill.md']);

/**
 * Valida o conteúdo de um arquivo de `.harness/` pelo caminho relativo a `.harness/`.
 * Caminho fora do contrato (ou com `..`, absoluto) gera `{ campo: '', regra: 'fora_do_contrato' }`.
 */
export function validarArquivo(caminhoRelativo, conteudo) {
  const arquivo = String(caminhoRelativo).replace(/\\/g, '/');
  const texto = Buffer.isBuffer(conteudo) ? conteudo.toString('utf8') : String(conteudo);
  const fora = [{ arquivo, campo: '', regra: 'fora_do_contrato' }];
  const partes = arquivo.split('/');
  if (/^[A-Za-z]:/.test(arquivo) || partes.some((p) => p === '' || p === '.' || p === '..')) return fora;

  if (TEXTO_LIVRE.has(arquivo)) return [];
  if (arquivo === 'handoff.md') return parseHandoff(texto, arquivo).desvios;

  const fato = /^memory\/([^/]+)\.md$/.exec(arquivo);
  if (fato) return RE_SLUG.test(fato[1]) ? validarFato(texto, { slug: fato[1], arquivo }) : fora;

  if (arquivo === 'auditoria/trocas.jsonl') {
    const desvios = [];
    normalizarLinhas(texto).split('\n').forEach((linha, i) => {
      if (linha.trim() === '') return;
      const r = lerJson(linha, arquivo);
      const prefixo = `linha ${i + 1}`;
      const locais = r.valor === undefined ? r.desvios : [...r.desvios, ...validarLinhaAuditoria(r.valor, arquivo)];
      for (const d of locais) desvios.push({ arquivo, campo: d.campo ? `${prefixo}.${d.campo}` : prefixo, regra: d.regra });
    });
    return desvios;
  }

  const tarefa = /^tasks\/([^/]+)\.json$/.exec(arquivo);
  const json = {
    'config.json': (v) => validarConfig(v, arquivo),
    'plan/revisao.json': (v) => validar('revisao', v, { arquivo }),
    'plan/aprovacao.json': (v) => validar('aprovacao', v, { arquivo }),
  }[arquivo] ?? (tarefa && /^T-[0-9]{3,5}$/.test(tarefa[1])
    ? (v) => {
      const d = validarTarefa(v, arquivo);
      if (tipoDe(v) === 'object' && typeof v.id === 'string' && v.id !== tarefa[1]) {
        d.push({ arquivo, campo: 'id', regra: 'igual_ao_nome_do_arquivo' });
      }
      return d;
    }
    : null);
  if (!json) return fora;
  const r = lerJson(texto, arquivo);
  if (r.valor === undefined) return r.desvios;
  return [...r.desvios, ...json(r.valor)];
}
