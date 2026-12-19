// Memória do projeto (RF-107, RNF-108, RNF-109): um fato por arquivo em `memory/<slug>.md` e uma
// linha por fato em `memory/INDEX.md`, gravados na mesma operação sob o lock do harness-store.
// Substituir um fato arquiva o antigo (o histórico fica). Proveniência (`fonte` e `data`) é
// obrigatória, e fato escrito por modelo é sempre `inferido`: só o usuário confirma.
import { parseCabecalho } from './harness-store/contrato.js';

const RE_SLUG = /^[a-z0-9-]{3,60}$/;
const TIPOS = ['decisao', 'fato', 'restricao', 'preferencia', 'contexto'];
const ORDEM = ['titulo', 'tipo', 'fonte', 'data', 'autor', 'certeza', 'status', 'substitui'];
const INDICE = 'memory/INDEX.md';
const T_ATIVOS = '## Ativos';
const T_ARQUIVADOS = '## Arquivados';

export class ErroMemoria extends Error {
  constructor(mensagem, codigo) {
    super(mensagem);
    this.name = 'ErroMemoria';
    this.codigo = codigo;
    this.retentavel = false;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: false };
  }
}

const umaLinha = (v) => typeof v === 'string' && v.trim() !== '' && !/[\r\n\u0000]/.test(v);

function serializar(campos, corpo) {
  const cab = ORDEM.filter((k) => campos[k] !== undefined && campos[k] !== '').map((k) => `${k}: ${campos[k]}`);
  return `${cab.join('\n')}\n\n${(corpo ?? '').replace(/^\n+/, '').replace(/\s+$/, '')}\n`;
}

/** Índice em duas listas de linhas (ativos e arquivados), com cada fato identificado pelo slug. */
function lerIndice(texto) {
  const ativos = [];
  const arquivados = [];
  let alvo = ativos;
  for (const l of (texto ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (l.trim() === T_ARQUIVADOS) alvo = arquivados;
    else if (l.trim() === T_ATIVOS) alvo = ativos;
    else if (/^- \[/.test(l)) alvo.push(l);
  }
  return { ativos, arquivados };
}

const slugDaLinha = (l) => /\]\(([a-z0-9-]+)\.md\)/.exec(l)?.[1];

function montarIndice({ ativos, arquivados }) {
  const bloco = (linhas) => (linhas.length ? `${linhas.join('\n')}\n` : '');
  return `# Memória\n\n${T_ATIVOS}\n\n${bloco(ativos)}\n${T_ARQUIVADOS}\n\n${bloco(arquivados)}`;
}

const linhaIndice = (c, slug, resumo) =>
  `- [${c.titulo}](${slug}.md) · ${c.tipo} · ${c.data} · ${resumo}`;

/** Resumo de uma linha: o informado ou o início do corpo. */
function resumir(resumo, corpo) {
  const base = (typeof resumo === 'string' && resumo.trim() ? resumo : String(corpo ?? '')).replace(/\s+/g, ' ').trim();
  return base.length > 160 ? `${base.slice(0, 157)}...` : base || '(sem resumo)';
}

/** @param {{ store: { atualizar: Function } }} opcoes */
export function criarMemoria({ store }) {
  if (!store || typeof store.atualizar !== 'function') throw new TypeError('criarMemoria exige um harness-store com `atualizar`');

  /** Arquiva `slug` dentro de uma operação já sob lock; devolve `[caminho, conteudo]` do fato e o índice ajustado. */
  async function arquivarNoLock(ler, indice, slug, substituidoPor) {
    const texto = await ler(`memory/${slug}.md`);
    if (texto === null) return null;
    const { campos, corpo } = parseCabecalho(texto);
    campos.status = 'arquivado';
    const nova = serializar(campos, corpo);
    const resumoAntigo = (indice.ativos.find((l) => slugDaLinha(l) === slug) ?? '').split(' · ').slice(3).join(' · ');
    indice.ativos = indice.ativos.filter((l) => slugDaLinha(l) !== slug);
    indice.arquivados = indice.arquivados.filter((l) => slugDaLinha(l) !== slug);
    const motivo = substituidoPor ? `substituído por ${substituidoPor}` : resumoAntigo || 'arquivado';
    indice.arquivados.push(linhaIndice(campos, slug, motivo));
    return [`memory/${slug}.md`, nova];
  }

  return {
    /**
     * Registra um fato. `autor: 'usuario'` pode confirmar; qualquer outro autor (agente/modelo) grava `inferido`.
     * Com `substitui`, o fato antigo é arquivado na mesma operação.
     */
    async registrarFato(f = {}) {
      const { slug, titulo, tipo, fonte, data, autor, substitui, corpo, resumo } = f;
      if (!RE_SLUG.test(String(slug))) throw new ErroMemoria('slug inválido: use [a-z0-9-], de 3 a 60 caracteres', 'validacao');
      if (!umaLinha(fonte) || !umaLinha(data)) {
        throw new ErroMemoria('proveniência obrigatória: informe `fonte` e `data` (uma linha cada)', 'proveniencia');
      }
      if (!umaLinha(titulo) || !TIPOS.includes(tipo) || !/^(usuario|[a-z0-9-]+\/[^\s/]+)$/.test(String(autor))) {
        throw new ErroMemoria('título (uma linha), tipo ou autor inválido', 'validacao');
      }
      if (substitui !== undefined && (!RE_SLUG.test(String(substitui)) || substitui === slug)) {
        throw new ErroMemoria('`substitui` deve ser o slug de outro fato', 'validacao');
      }
      const certeza = autor === 'usuario' && f.certeza !== 'inferido' ? 'confirmado' : 'inferido';
      const campos = { titulo, tipo, fonte, data, autor, certeza, status: 'ativo', ...(substitui ? { substitui } : {}) };

      await store.atualizar(async ({ ler }) => {
        if ((await ler(`memory/${slug}.md`)) !== null) throw new ErroMemoria(`já existe um fato com o slug ${slug}`, 'slug_existente');
        const indice = lerIndice(await ler(INDICE));
        const saida = [];
        if (substitui) {
          const antigo = await arquivarNoLock(ler, indice, substitui, slug);
          if (!antigo) throw new ErroMemoria(`fato substituído não existe: ${substitui}`, 'substitui_inexistente');
          saida.push(antigo);
        }
        indice.ativos.push(linhaIndice(campos, slug, resumir(resumo, corpo)));
        saida.push([`memory/${slug}.md`, serializar(campos, corpo)], [INDICE, montarIndice(indice)]);
        return saida;
      });
    },

    /** Arquiva um fato sem substituí-lo. */
    async arquivarFato(slug) {
      if (!RE_SLUG.test(String(slug))) throw new ErroMemoria('slug inválido', 'validacao');
      await store.atualizar(async ({ ler }) => {
        const indice = lerIndice(await ler(INDICE));
        const antigo = await arquivarNoLock(ler, indice, slug, null);
        if (!antigo) throw new ErroMemoria(`fato não existe: ${slug}`, 'fato_inexistente');
        return [antigo, [INDICE, montarIndice(indice)]];
      });
    },
  };
}
