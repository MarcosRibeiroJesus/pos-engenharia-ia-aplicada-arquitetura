// Avaliação dos critérios em sessão NOVA do principal (T072, RF-124, RNF-107, D-087, ADR-0005).
// Independência: cada chamada ao motor é sem `sessionId` (nunca retoma a sessão do chat) e o
// validador precisa ser o principal vigente. Critério sem evidência reprova. No máximo 3 chamadas
// (saída inválida é refeita com o erro de validação no texto, não às cegas). Principal sem cota,
// saída inválida esgotada ou plano alterado deixam a tarefa em `em_validacao` (nunca reprovam
// nem concluem por falha do avaliador). A gravação de `concluida` é só de `tarefas.transicionar`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ErroTarefa } from './tarefas.js';

export const MAX_CHAMADAS = 3;

const prompt = (nome) => readFileSync(fileURLToPath(new URL(`./prompts/${nome}.md`, import.meta.url)), 'utf8');
const preencher = (modelo, vars) => modelo.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

export const ESQUEMA_AVALIACAO = Object.freeze({
  type: 'object',
  properties: { criterios: { type: 'array' } },
  required: ['criterios'],
});

/** Mensagem do 1º problema da saída (ids que não batem com os da tarefa), ou null. */
export function validarCriterios(estruturado, criterios) {
  const itens = estruturado?.criterios;
  if (!Array.isArray(itens)) return 'o campo "criterios" deve ser uma lista';
  const esperados = new Set(criterios.map((c) => c.id));
  const vistos = new Set();
  for (let i = 0; i < itens.length; i += 1) {
    const it = itens[i];
    if (it === null || typeof it !== 'object' || Array.isArray(it)) return `criterios[${i}] deve ser um objeto`;
    if (!esperados.has(it.id)) return `criterios[${i}].id "${it.id}" não é critério da tarefa (esperados: ${[...esperados].join(', ')})`;
    if (vistos.has(it.id)) return `criterios[${i}].id "${it.id}" repetido`;
    vistos.add(it.id);
    if (typeof it.atendido !== 'boolean') return `criterios[${i}].atendido deve ser booleano`;
    if (typeof it.evidencia !== 'string') return `criterios[${i}].evidencia deve ser um texto`;
  }
  const faltam = [...esperados].filter((id) => !vistos.has(id));
  if (faltam.length) return `faltam os critérios: ${faltam.join(', ')}`;
  return null;
}

/**
 * @param {{ motor: {enviar:Function}, ehPrincipal: (par:object)=>boolean|Promise<boolean>, agora?: ()=>number }} opcoes
 */
export function criarAvaliadorCriterios({ motor, ehPrincipal, agora = Date.now } = {}) {
  if (!motor || typeof motor.enviar !== 'function') throw new TypeError('criarAvaliadorCriterios exige `motor`');
  if (typeof ehPrincipal !== 'function') throw new TypeError('criarAvaliadorCriterios exige `ehPrincipal`');

  /**
   * @returns {Promise<{ estado:'aprovada'|'reprovada'|'em_validacao', motivo:string|null, criterios:object[], validador:object, aviso:object|null, chamadas:number }>}
   */
  async function avaliar({ tarefa, commit, testes = [], validador } = {}) {
    const base = { criterios: [], validador, aviso: null, chamadas: 0 };
    if (!validador || !(await ehPrincipal(validador))) {
      return { ...base, estado: 'em_validacao', motivo: 'validador_nao_principal', aviso: { texto: 'o validador precisa ser o principal vigente' } };
    }
    const vars = {
      titulo: tarefa.titulo, descricao: tarefa.descricao ?? '', commit,
      testes: testes.map((t) => `- ${t.comando}: ${t.codigo}`).join('\n'),
      criterios: tarefa.criterios.map((c) => `- ${c.id}: ${c.texto}`).join('\n'),
    };
    let mensagem = preencher(prompt('avaliacao'), vars);
    let ultimoErro = '';
    for (let n = 1; n <= MAX_CHAMADAS; n += 1) {
      // Sessão nova a cada chamada: nunca passa `sessionId`.
      const r = await motor.enviar({ mensagem, esquema: ESQUEMA_AVALIACAO });
      base.chamadas = n;
      if (r.ok) {
        const problema = validarCriterios(r.estruturado, tarefa.criterios);
        if (problema === null) {
          const criterios = r.estruturado.criterios.map(({ id, atendido, evidencia }) => ({ id, atendido, evidencia }));
          const sem = criterios.filter((c) => c.atendido !== true || c.evidencia.trim() === '');
          return {
            ...base, criterios, estado: sem.length ? 'reprovada' : 'aprovada',
            motivo: sem.length ? `critério sem atendido=true e evidência: ${sem.map((c) => c.id).join(', ')}` : null,
          };
        }
        ultimoErro = problema;
      } else if (r.retentavel) {
        ultimoErro = r.mensagem;
      } else {
        const motivo = r.categoria;
        return { ...base, estado: 'em_validacao', motivo, aviso: { texto: r.mensagem, horario: new Date(agora()).toISOString() } };
      }
      mensagem = preencher(prompt('avaliacao-retentativa'), { ...vars, erro: ultimoErro });
    }
    return {
      ...base, estado: 'em_validacao', motivo: 'avaliacao_invalida',
      aviso: { texto: `saída inválida após ${MAX_CHAMADAS} chamadas: ${ultimoErro}`.slice(0, 2000), horario: new Date(agora()).toISOString() },
    };
  }

  return { avaliar };
}

/**
 * Encadeia gate de código (T071) → avaliação (T072) → transição validada da tarefa → passo
 * pós-conclusão (T074, RF-130, D-092): `aposConcluir({ id, commit })` roda sozinho depois de gravar
 * `concluida`, sem confirmação; qualquer falha dele vira aviso e nunca desfaz a conclusão.
 * @param {{ gate: {avaliar:Function}, avaliador: {avaliar:Function}, tarefas: object, agora?: ()=>number,
 *   aposConcluir?: (p:{id:string, commit:string})=>Promise<object> }} opcoes
 */
export function criarConclusao({ gate, avaliador, tarefas, agora = Date.now, aposConcluir } = {}) {
  if (!gate || !avaliador || !tarefas) throw new TypeError('criarConclusao exige gate, avaliador e tarefas');

  const reprovar = async (id, motivo) => {
    await tarefas.transicionar(id, 'reprovada', { ator: 'harness', por: 'harness', motivo });
    return { estado: 'reprovada', motivo };
  };

  async function concluir({ id, comandos, cwd, commit, validador } = {}) {
    const tarefa = await tarefas.ler(id);
    if (tarefa.status !== 'em_validacao') {
      throw new ErroTarefa(`a avaliação exige a tarefa em em_validacao (está em ${tarefa.status})`, 'transicao_invalida');
    }
    let avaliacao;
    const g = await gate.avaliar({
      comandos, cwd, commit,
      motor: async () => {
        avaliacao = await avaliador.avaliar({ tarefa, commit, validador, testes: comandos.map((comando) => ({ comando, codigo: 0 })) });
        return avaliacao;
      },
    });
    if (!g.aprovado) {
      if (g.motivo === 'teste_falhou') return reprovar(id, 'teste_falhou');
      return { estado: 'em_validacao', motivo: g.motivo, aviso: g.aviso ? { texto: g.aviso, horario: new Date(agora()).toISOString() } : null };
    }
    if (avaliacao.estado === 'reprovada') return reprovar(id, avaliacao.motivo);
    if (avaliacao.estado === 'em_validacao') return { estado: 'em_validacao', motivo: avaliacao.motivo, aviso: avaliacao.aviso };
    const validacao = { commit, testes: g.testes, criterios: avaliacao.criterios, validador, data: new Date(agora()).toISOString() };
    try {
      await tarefas.transicionar(id, 'concluida', { ator: 'principal', por: 'principal', motivo: 'critérios atendidos com evidência', validacao });
    } catch (e) {
      if (e?.name === 'ErroTarefa' && ['plano_alterado', 'validacao_insuficiente'].includes(e.codigo)) {
        return { estado: 'em_validacao', motivo: e.codigo, aviso: { texto: e.message, horario: new Date(agora()).toISOString() } };
      }
      throw e;
    }
    if (typeof aposConcluir !== 'function') return { estado: 'concluida', motivo: null };
    let integracao;
    try {
      integracao = await aposConcluir({ id, commit });
    } catch (e) {
      integracao = { passo: 'nenhum', resultado: 'falhou', erro: String(e?.message ?? e).slice(0, 500), codigo: e?.codigo ?? null };
    }
    return { estado: 'concluida', motivo: null, integracao };
  }

  return { concluir };
}
