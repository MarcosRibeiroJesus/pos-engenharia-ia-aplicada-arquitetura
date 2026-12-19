// Revisão do plano com checklist e saída estruturada (T054, RF-114, RNF-107).
// Saída inválida é refeita até 2 vezes, reenviando o erro de validação específico (não às cegas).
// Esgotadas as retentativas, a revisão é gravada como "falhou": nunca finge sucesso.
// Erro não retentável do motor (cota, autenticação) para na hora e não grava nada.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { erro } from './motor-chat/interface.js';

export const MAX_RETENTATIVAS = 2;

const prompt = (nome) => readFileSync(fileURLToPath(new URL(`./prompts/${nome}.md`, import.meta.url)), 'utf8');
const preencher = (modelo, vars) => modelo.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

export const ESQUEMA_REVISAO = Object.freeze({
  type: 'object',
  properties: { itens: { type: 'array' } },
  required: ['itens'],
});

/** Devolve a mensagem do 1º problema da saída, ou null se válida. */
export function validarItens(estruturado) {
  const itens = estruturado?.itens;
  if (!Array.isArray(itens) || itens.length < 1) return 'o campo "itens" deve ter ao menos 1 item';
  for (let i = 0; i < itens.length; i += 1) {
    const it = itens[i];
    if (it === null || typeof it !== 'object' || Array.isArray(it)) return `itens[${i}] deve ser um objeto`;
    if (typeof it.regra !== 'string' || it.regra.trim() === '' || it.regra.length > 300) return `itens[${i}].regra deve ser um texto de 1 a 300 caracteres`;
    if (typeof it.ok !== 'boolean') return `itens[${i}].ok deve ser booleano`;
    if (typeof it.observacao !== 'string' || it.observacao.length > 2000) return `itens[${i}].observacao deve ser um texto de até 2000 caracteres`;
  }
  return null;
}

export function criarRevisor({ sessao, plano, revisor, agora = Date.now }) {
  if (!sessao || !plano || !revisor) throw new TypeError('criarRevisor exige sessao, plano e revisor');

  const gravar = (resultado, itens) => plano.gravarRevisao({
    data: new Date(agora()).toISOString(),
    revisor: { agente: revisor.agente, modelo: revisor.modelo },
    resultado,
    itens,
  });

  return {
    async revisar() {
      const [spec, corpo] = await Promise.all([plano.ler('spec'), plano.ler('plano')]);
      if (spec === null || corpo === null) return erro('validacao', 'spec.md e plan.md precisam existir para a revisão');

      let mensagem = preencher(prompt('revisao'), { spec, plano: corpo });
      let ultimoErro = '';
      for (let tentativa = 0; tentativa <= MAX_RETENTATIVAS; tentativa += 1) {
        const r = await sessao.enviar(mensagem, { esquema: ESQUEMA_REVISAO });
        if (r.ok) {
          const problema = validarItens(r.estruturado);
          if (problema === null) {
            const itens = r.estruturado.itens.map(({ regra, ok, observacao }) => ({ regra, ok, observacao }));
            const resultado = itens.every((i) => i.ok) ? 'ok' : 'com_achados';
            await gravar(resultado, itens);
            return { ok: true, resultado, itens };
          }
          ultimoErro = problema;
        } else if (r.categoria === 'fora_do_esquema') {
          ultimoErro = r.mensagem;
        } else {
          return r; // não retentável: repassa como valor, sem gravar
        }
        mensagem = preencher(prompt('revisao-retentativa'), { erro: ultimoErro });
      }
      await gravar('falhou', [{
        regra: 'Revisão automática do plano',
        ok: false,
        observacao: `saída inválida após ${MAX_RETENTATIVAS + 1} tentativas: ${ultimoErro}`.slice(0, 2000),
      }]);
      return { ok: false, resultado: 'falhou', categoria: 'fora_do_esquema', retentavel: false, mensagem: ultimoErro };
    },
  };
}
