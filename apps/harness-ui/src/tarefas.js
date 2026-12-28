// Máquina de estados das tarefas (RF-115, RF-125, RF-126; tabela de estados da spec).
// Única porta de mudança de `status`: transição validada por código, `historico` só de acréscimo,
// `tasks/INDEX.md` derivado e regenerado junto, sob o mesmo lock do store. A cada leitura, uma
// tarefa `concluida` sem validação que satisfaça o RF-124 volta a `em_validacao` e é auditada.
// Relógio, `auditar` e `ehPrincipal` são injetáveis. Nada aqui grava fora da API do store.
import { promises as fsReal } from 'node:fs';
import { join } from 'node:path';
import { parseHandoff } from './harness-store/contrato.js';

export const ESTADOS = Object.freeze(['pendente', 'em_andamento', 'em_validacao', 'concluida', 'reprovada', 'bloqueada', 'cancelada']);

// de -> para -> atores permitidos (a coluna "quem" da tabela). `concluida -> em_validacao` não
// existe aqui: só a autocorreção (RF-125) faz essa volta.
const TABELA = Object.freeze({
  pendente: { em_andamento: ['harness'] },
  em_andamento: { em_validacao: ['agente', 'harness'], pendente: ['harness'], bloqueada: ['harness', 'agente'] },
  bloqueada: { pendente: ['usuario', 'principal'] },
  em_validacao: { concluida: ['principal'], reprovada: ['principal', 'harness'] },
  reprovada: { em_andamento: ['harness'] },
  concluida: {},
  cancelada: {},
});
const CANCELAVEL_POR = ['usuario', 'principal'];

export class ErroTarefa extends Error {
  constructor(mensagem, codigo, detalhes) {
    super(mensagem);
    this.name = 'ErroTarefa';
    this.codigo = codigo;
    this.retentavel = false;
    this.detalhes = detalhes;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: false, detalhes: this.detalhes };
  }
}

const arquivoDe = (id) => `tasks/${id}.json`;
const copia = (o) => JSON.parse(JSON.stringify(o));
const ehIdTarefa = (id) => typeof id === 'string' && /^T-[0-9]{3,5}$/.test(id);

/**
 * @param {{ store: object, plano: {aprovacaoValida:Function}, agora?: ()=>number,
 *   auditar?: (linha:object)=>Promise<void>, dirHarness?: string, fs?: object,
 *   ehPrincipal?: (par:{agente:string,modelo:string})=>boolean|Promise<boolean>,
 *   aoMudar?: (tarefa:object)=>void }} opcoes (`aoMudar`: chamado depois de cada gravação, T080)
 */
export function criarTarefas({ store, plano, agora = Date.now, auditar, dirHarness, fs = fsReal, ehPrincipal, aoMudar } = {}) {
  if (!store || !plano) throw new TypeError('criarTarefas exige `store` e `plano`');
  if (typeof ehPrincipal !== 'function') throw new TypeError('criarTarefas exige `ehPrincipal` (papel principal da configuração vigente)');
  if (typeof auditar !== 'function') throw new TypeError('criarTarefas exige `auditar`');
  const iso = () => new Date(agora()).toISOString();

  /** RF-124: devolve `null` se satisfeito, ou `{ codigo, motivo }`. */
  async function problemaDeValidacao(t) {
    const v = t.validacao;
    if (!v) return { codigo: 'validacao_insuficiente', motivo: 'sem validacao' };
    if (!Array.isArray(v.testes) || v.testes.some((x) => x.codigo !== 0)) {
      return { codigo: 'validacao_insuficiente', motivo: 'teste com codigo de saida diferente de 0' };
    }
    const porId = new Map((v.criterios ?? []).map((c) => [c.id, c]));
    const faltam = (t.criterios ?? []).filter((c) => {
      const a = porId.get(c.id);
      return !a || a.atendido !== true || typeof a.evidencia !== 'string' || a.evidencia.trim() === '';
    });
    if (!(t.criterios ?? []).length || faltam.length) {
      return { codigo: 'validacao_insuficiente', motivo: `criterio sem atendido=true e evidencia: ${faltam.map((c) => c.id).join(', ') || 'nenhum criterio'}` };
    }
    if (!v.validador || !(await ehPrincipal(v.validador))) {
      return { codigo: 'validacao_insuficiente', motivo: 'validador nao tem o papel principal' };
    }
    if (!(await plano.aprovacaoValida())) return { codigo: 'plano_alterado', motivo: 'plano_alterado: aprovacao invalida' };
    return null;
  }

  const rotulo = (r) => (r ? `${r.agente}/${r.modelo}` : '-');
  const escapar = (s) => String(s).replace(/\|/g, '/').replace(/\r?\n/g, ' ');

  function indiceDe(tarefas) {
    const linhas = [...tarefas].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((t) => `| ${t.id} | ${escapar(t.titulo)} | ${t.status} | ${rotulo(t.responsavel)} |`);
    return ['# Tarefas', '', '<!-- derivado de tasks/*.json: não edite -->', '',
      '| id | título | status | responsável |', '|---|---|---|---|', ...linhas, ''].join('\n');
  }

  async function ids() {
    if (!dirHarness) throw new TypeError('listar exige `dirHarness`');
    let nomes;
    try { nomes = await fs.readdir(join(dirHarness, 'tasks')); } catch (e) { if (e?.code === 'ENOENT') return []; throw e; }
    return nomes.map((n) => /^(T-[0-9]{3,5})\.json$/.exec(n)?.[1]).filter(Boolean).sort();
  }

  /** Lê todas as tarefas sob o lock (`ler` do `atualizar`). */
  async function todasSobLock(ler) {
    const saida = [];
    for (const id of await ids()) {
      const txt = await ler(arquivoDe(id));
      if (txt !== null) saida.push(JSON.parse(txt));
    }
    return saida;
  }

  /** Aplica `mudar(tarefa|null)` a uma tarefa; grava tarefa e INDEX juntos. */
  async function gravar(id, mudar) {
    let resultado;
    let evento = null;
    let gravou = false;
    await store.atualizar(async ({ ler }) => {
      const txt = await ler(arquivoDe(id));
      const atual = txt === null ? null : JSON.parse(txt);
      const saida = await mudar(atual);
      resultado = saida.tarefa;
      evento = saida.evento ?? null;
      if (!saida.gravar) return [];
      gravou = true;
      const outras = (await todasSobLock(ler)).filter((t) => t.id !== id);
      return [[arquivoDe(id), saida.tarefa], ['tasks/INDEX.md', indiceDe([...outras, saida.tarefa])]];
    });
    if (evento) await auditar(evento);
    if (gravou && typeof aoMudar === 'function') { try { aoMudar(copia(resultado)); } catch { /* assinante com defeito */ } }
    return copia(resultado);
  }

  async function corrigir(t) {
    if (t.status !== 'concluida') return null;
    const p = await problemaDeValidacao(t);
    if (!p) return null;
    const data = iso();
    const corrigida = copia(t);
    corrigida.status = 'em_validacao';
    corrigida.historico.push({ de: 'concluida', para: 'em_validacao', por: 'harness', data, motivo: `conclusao_invalida: ${p.motivo}` });
    return { tarefa: corrigida, evento: { id: `conclusao_invalida-${t.id}-${agora()}`, tipo: 'conclusao_invalida', data, tarefa: t.id, motivo: p.motivo } };
  }

  return {
    ESTADOS,

    /** Cria a tarefa em `pendente` (primeira linha do histórico: `de: null`). */
    criar(entrada) {
      if (!ehIdTarefa(entrada?.id)) throw new ErroTarefa('id de tarefa inválido', 'id_invalido');
      const nova = {
        ...copia(entrada), status: 'pendente', responsavel: entrada.responsavel ?? null,
        historico: [{ de: null, para: 'pendente', por: 'harness', data: iso(), motivo: 'criada' }],
      };
      return gravar(entrada.id, (atual) => {
        if (atual) throw new ErroTarefa(`tarefa ${entrada.id} já existe`, 'ja_existe');
        return { tarefa: nova, gravar: true };
      });
    },

    /** Define o responsável sem mudar o status (T068): só pendente, reprovada ou em_andamento (troca de agente). */
    delegar(id, responsavel) {
      if (!ehIdTarefa(id)) throw new ErroTarefa('id de tarefa inválido', 'id_invalido');
      return gravar(id, async (atual) => {
        if (!atual) throw new ErroTarefa(`tarefa ${id} não encontrada`, 'nao_encontrada');
        if (!['pendente', 'reprovada', 'em_andamento'].includes(atual.status)) {
          throw new ErroTarefa(`não é possível delegar tarefa ${atual.status}`, 'transicao_invalida');
        }
        return { tarefa: { ...copia(atual), responsavel: copia(responsavel) }, gravar: true };
      });
    },

    /** Lê a tarefa com autocorreção (RF-125). */
    async ler(id) {
      if (!ehIdTarefa(id)) throw new ErroTarefa('id de tarefa inválido', 'id_invalido');
      const txt = await store.ler(arquivoDe(id));
      if (txt === null) throw new ErroTarefa(`tarefa ${id} não encontrada`, 'nao_encontrada');
      const t = JSON.parse(txt);
      if (t.status !== 'concluida' || !(await problemaDeValidacao(t))) return copia(t);
      return gravar(id, async (atual) => {
        const c = atual && (await corrigir(atual));
        return c ? { ...c, gravar: true } : { tarefa: atual, gravar: false };
      });
    },

    async listar() {
      const saida = [];
      for (const id of await ids()) saida.push(await this.ler(id));
      return saida;
    },

    /** Regenera `tasks/INDEX.md` do zero a partir das tarefas. */
    async regenerarIndice() {
      await store.atualizar(async ({ ler }) => [['tasks/INDEX.md', indiceDe(await todasSobLock(ler))]]);
    },

    /**
     * Única forma de mudar `status` (RF-126). `ator`: harness | agente | principal | usuario.
     * `responsavel` (par) é exigido para iniciar; `validacao` para concluir; `bloqueio` para bloquear.
     */
    transicionar(id, para, { ator, por, motivo, responsavel, validacao, bloqueio } = {}) {
      if (!ehIdTarefa(id)) throw new ErroTarefa('id de tarefa inválido', 'id_invalido');
      return gravar(id, async (atual) => {
        if (!atual) throw new ErroTarefa(`tarefa ${id} não encontrada`, 'nao_encontrada');
        const de = atual.status;
        const permitidos = para === 'cancelada' && de !== 'concluida' && de !== 'cancelada' ? CANCELAVEL_POR : TABELA[de]?.[para];
        if (!permitidos) throw new ErroTarefa(`transição ${de} → ${para} fora da tabela`, 'transicao_invalida');
        if (!permitidos.includes(ator)) throw new ErroTarefa(`${ator ?? 'ator desconhecido'} não pode fazer ${de} → ${para}`, 'ator_nao_permitido');
        if (['bloqueada', 'reprovada', 'cancelada'].includes(para) && (typeof motivo !== 'string' || motivo.trim() === '')) {
          throw new ErroTarefa(`${para} exige motivo`, 'motivo_obrigatorio');
        }
        const nova = copia(atual);
        if (para === 'em_andamento' && de === 'pendente') {
          if (!(await plano.aprovacaoValida())) throw new ErroTarefa('a tarefa só começa com aprovação válida do plano', 'sem_aprovacao');
          if (responsavel) nova.responsavel = responsavel;
          if (!nova.responsavel) throw new ErroTarefa('a tarefa precisa de responsável para começar', 'sem_responsavel');
        }
        if (para === 'pendente' && de === 'em_andamento') {
          const h = await store.ler('handoff.md');
          if (h === null || parseHandoff(h).desvios.length) throw new ErroTarefa('a devolução exige handoff.md gravado e dentro do contrato', 'sem_handoff');
        }
        if (para === 'em_andamento' && de === 'reprovada' && responsavel) nova.responsavel = responsavel;
        if (para === 'bloqueada') {
          if (!bloqueio?.motivo) throw new ErroTarefa('bloqueada exige { motivo, desde }', 'bloqueio_obrigatorio');
          nova.bloqueio = copia(bloqueio);
        }
        if (de === 'bloqueada') delete nova.bloqueio;
        if (para === 'concluida') {
          nova.validacao = copia(validacao ?? {});
          if (!validacao) delete nova.validacao;
          const p = await problemaDeValidacao(nova);
          if (p) throw new ErroTarefa(`não pode concluir: ${p.motivo}`, p.codigo);
        }
        nova.status = para;
        nova.historico.push({ de, para, por: por ?? ator, data: iso(), motivo: motivo ?? '' });
        return { tarefa: nova, gravar: true };
      });
    },
  };
}
