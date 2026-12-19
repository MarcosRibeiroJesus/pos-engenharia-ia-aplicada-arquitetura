// Plano: spec.md, plan.md, grill.md, revisao.json e aprovacao.json (RF-112, RF-113, H3.d, H3.e, H3.f).
// Toda gravação passa pela API do store (que audita e valida o contrato). O relógio é injetável.
// Pulos antes da aprovação ficam em `aprovacao.json` de RASCUNHO: hashes zerados, que nunca
// conferem com arquivo real, então `aprovacaoValida()` continua falsa e pular não dispensa aprovar.
import { createHash } from 'node:crypto';

export const ETAPAS = Object.freeze(['contexto', 'grill']);
const ARQ = Object.freeze({
  spec: 'plan/spec.md', plano: 'plan/plan.md', grill: 'plan/grill.md',
  revisao: 'plan/revisao.json', aprovacao: 'plan/aprovacao.json',
});
const HASH_ZERO = '0'.repeat(64);

export const sha256 = (dados) => createHash('sha256').update(dados).digest('hex');

export class ErroPlano extends Error {
  constructor(mensagem, codigo) {
    super(mensagem);
    this.name = 'ErroPlano';
    this.codigo = codigo;
    this.retentavel = false;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: false };
  }
}

/** @param {{ store: {escrever:Function, ler:Function}, agora?: ()=>number }} opcoes */
export function criarPlano({ store, agora = Date.now } = {}) {
  if (!store) throw new TypeError('criarPlano exige `store`');
  const iso = () => new Date(agora()).toISOString();
  const lerJson = async (rel) => {
    const t = await store.ler(rel);
    return t === null ? null : JSON.parse(t);
  };
  const hashDe = async (rel) => {
    const b = await store.ler(rel, { codificacao: 'buffer' });
    return b === null ? null : sha256(b);
  };

  async function etapasPuladas() {
    return (await lerJson(ARQ.aprovacao))?.etapas_puladas ?? [];
  }

  async function aprovacaoValida() {
    const ap = await lerJson(ARQ.aprovacao);
    if (!ap) return false;
    const [hs, hp] = await Promise.all([hashDe(ARQ.spec), hashDe(ARQ.plano)]);
    return hs !== null && hp !== null && ap.hashSpec === hs && ap.hashPlano === hp;
  }

  return {
    gravarSpec: (texto) => store.escrever(ARQ.spec, texto),
    gravarPlano: (texto) => store.escrever(ARQ.plano, texto),
    gravarGrill: (texto) => store.escrever(ARQ.grill, texto),
    gravarRevisao: (revisao) => store.escrever(ARQ.revisao, revisao),
    ler: (qual) => {
      if (!ARQ[qual]) throw new ErroPlano(`arquivo desconhecido: ${qual}`, 'arquivo_invalido');
      return store.ler(ARQ[qual]);
    },
    etapasPuladas,
    aprovacaoValida,

    /** Registra o pulo com data; repetir a mesma etapa não duplica. */
    async pular(etapa) {
      if (!ETAPAS.includes(etapa)) throw new ErroPlano(`etapa inválida: ${etapa}`, 'etapa_invalida');
      const atual = await lerJson(ARQ.aprovacao);
      const puladas = atual?.etapas_puladas ?? [];
      if (puladas.some((e) => e.etapa === etapa)) return puladas;
      const novas = [...puladas, { etapa, data: iso() }];
      await store.escrever(ARQ.aprovacao, {
        aprovadoPor: 'usuario', data: iso(),
        hashSpec: atual?.hashSpec ?? HASH_ZERO, hashPlano: atual?.hashPlano ?? HASH_ZERO,
        revisao: atual?.revisao ?? 'falhou', etapas_puladas: novas,
      });
      return novas;
    },

    /** Só a ação explícita (`confirmar === true`) grava a aprovação. */
    async aprovar(entrada) {
      if (entrada?.confirmar !== true) {
        throw new ErroPlano('a aprovação exige confirmação explícita do usuário', 'confirmacao_necessaria');
      }
      const [hashSpec, hashPlano] = await Promise.all([hashDe(ARQ.spec), hashDe(ARQ.plano)]);
      if (hashSpec === null || hashPlano === null) {
        throw new ErroPlano('spec.md e plan.md precisam existir para aprovar', 'plano_incompleto');
      }
      const rev = await lerJson(ARQ.revisao);
      if (!rev) throw new ErroPlano('o plano precisa de revisão antes da aprovação', 'sem_revisao');
      const aprovacao = {
        aprovadoPor: 'usuario', data: iso(), hashSpec, hashPlano,
        revisao: rev.resultado, etapas_puladas: await etapasPuladas(),
      };
      await store.escrever(ARQ.aprovacao, aprovacao);
      return aprovacao;
    },

    /**
     * Situação legível da aprovação, para o consumidor não interpretar hashes: `ausente` (sem arquivo),
     * `rascunho` (só pulos registrados, hashes zerados), `valida` (hashes conferem com spec e plano)
     * ou `invalida` (spec ou plano mudaram depois da aprovação, ou o arquivo está ilegível).
     */
    async situacaoAprovacao() {
      let ap;
      try { ap = await lerJson(ARQ.aprovacao); } catch { return { estado: 'invalida', etapasPuladas: [] }; }
      if (!ap) return { estado: 'ausente', etapasPuladas: [] };
      const etapasPuladas = Array.isArray(ap.etapas_puladas) ? ap.etapas_puladas : [];
      if (ap.hashSpec === HASH_ZERO || ap.hashPlano === HASH_ZERO) return { estado: 'rascunho', etapasPuladas };
      return { estado: (await aprovacaoValida()) ? 'valida' : 'invalida', etapasPuladas };
    },

    /** Forma de `GET /api/plano`. */
    async estado() {
      const [spec, plano, grill, revisao, aprovacao] = await Promise.all([
        store.ler(ARQ.spec), store.ler(ARQ.plano), store.ler(ARQ.grill),
        lerJson(ARQ.revisao), lerJson(ARQ.aprovacao),
      ]);
      return { spec, plano, grill, revisao, aprovacao, aprovacaoValida: await aprovacaoValida(), etapasPuladas: aprovacao?.etapas_puladas ?? [] };
    },
  };
}
