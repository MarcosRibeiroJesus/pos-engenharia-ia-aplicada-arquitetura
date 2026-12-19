// Quebra do plano em tarefas (T055, RF-117, H5.b).
// O motor propõe tarefas em saída estruturada; cada proposta é validada sozinha no esquema do contrato.
// Só as válidas são gravadas, pela API de `tarefas.js` (nasce `pendente`); as inválidas voltam em
// `recusadas` com o motivo, e nada é gravado quando a saída do motor falha ou foge do esquema.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { erro } from './motor-chat/interface.js';
import { validarPropostas } from './harness-store/contrato.js';

const prompt = (nome) => readFileSync(fileURLToPath(new URL(`./prompts/${nome}.md`, import.meta.url)), 'utf8');
const preencher = (modelo, vars) => modelo.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

export const ESQUEMA_QUEBRA = Object.freeze({
  type: 'object',
  properties: { tarefas: { type: 'array' } },
  required: ['tarefas'],
});

const idDe = (n) => `T-${String(n).padStart(3, '0')}`;

export function criarQuebrador({ sessao, plano, tarefas }) {
  if (!sessao || !plano || !tarefas) throw new TypeError('criarQuebrador exige sessao, plano e tarefas');

  return {
    async quebrar() {
      const [spec, corpo] = await Promise.all([plano.ler('spec'), plano.ler('plano')]);
      if (spec === null || corpo === null) return erro('validacao', 'spec.md e plan.md precisam existir para quebrar o plano');

      const r = await sessao.enviar(preencher(prompt('quebra'), { spec, plano: corpo }), { esquema: ESQUEMA_QUEBRA });
      if (!r.ok) return r;

      const { validas, recusadas } = validarPropostas(r.estruturado);
      // índice original de cada válida, para a recusa por regra extra apontar a proposta certa
      const indices = [];
      (r.estruturado?.tarefas ?? []).forEach((p, i) => { if (validas.includes(p)) indices.push(i); });

      const existentes = await tarefas.listar();
      let proximo = existentes.reduce((m, t) => Math.max(m, Number(/^T-(\d+)$/.exec(t.id)?.[1] ?? 0)), 0) + 1;

      const criadas = [];
      for (let k = 0; k < validas.length; k += 1) {
        const p = validas[k];
        const indice = indices[k];
        const ids = p.criterios.map((c) => c.id);
        if (new Set(ids).size !== ids.length) {
          recusadas.push({ indice, erros: [{ arquivo: 'propostas', campo: 'criterios', regra: 'criterio_id_duplicado' }] });
          continue;
        }
        const id = idDe(proximo);
        proximo += 1;
        try {
          await tarefas.criar({ ...p, id });
          criadas.push(id);
        } catch (e) {
          if (e?.codigo !== 'ja_existe') throw e;
          recusadas.push({ indice, erros: [{ arquivo: 'propostas', campo: 'id', regra: 'ja_existe' }] });
        }
      }
      recusadas.sort((a, b) => a.indice - b.indice);
      return { ok: true, criadas, recusadas };
    },
  };
}
