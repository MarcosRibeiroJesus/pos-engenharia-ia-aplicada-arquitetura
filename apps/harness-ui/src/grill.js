// Grill e geração de spec e plano (T053, RF-110, RF-111, RNF-107).
// Uma pergunta por vez: a próxima só sai depois de a atual ser respondida ou pulada.
// A geração usa saída estruturada; fora do esquema vira erro e nada é gravado.
// Toda gravação passa pela API do plano (que passa pelo store).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { erro } from './motor-chat/interface.js';

const prompt = (nome) => readFileSync(fileURLToPath(new URL(`./prompts/${nome}.md`, import.meta.url)), 'utf8');
const preencher = (modelo, vars) => modelo.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');

export const ESQUEMA_PERGUNTA = Object.freeze({
  type: 'object', properties: { pergunta: { type: 'string' } }, required: ['pergunta'],
});
export const ESQUEMA_TEXTO = Object.freeze({
  type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'],
});

/** Mantém só a primeira pergunta (até o primeiro "?"). */
function primeiraPergunta(texto) {
  const t = String(texto).trim();
  const i = t.indexOf('?');
  return (i === -1 ? t : t.slice(0, i + 1)).trim();
}

/** `inicial` ({ itens, pendente }) reidrata o grill depois de um reinício (estado persistido por quem o usa). */
export function criarGrill({ sessao, plano, inicial = null }) {
  const itens = Array.isArray(inicial?.itens) ? inicial.itens.map((i) => ({ ...i })) : []; // { pergunta, resposta?, pulada? }
  let pendente = typeof inicial?.pendente === 'string' && inicial.pendente !== '' ? inicial.pendente : null;

  const renderGrill = () => (itens.length === 0
    ? '(nenhuma pergunta ainda)'
    : itens.map((it, i) => `## ${i + 1}. ${it.pergunta}\n\n${it.pulada ? '_(pulada)_' : it.resposta}\n`).join('\n'));

  const gravar = () => plano.gravarGrill(`# Grill\n\n${renderGrill()}`);

  async function fechar(item) {
    itens.push(item);
    pendente = null;
    await gravar();
    return { ok: true };
  }

  async function gerarTexto(nome, vars) {
    const r = await sessao.enviar(preencher(prompt(nome), vars), { esquema: ESQUEMA_TEXTO });
    if (!r.ok) return r;
    if (typeof r.estruturado?.texto !== 'string' || r.estruturado.texto.trim() === '') {
      return erro('fora_do_esquema', 'a saída não traz texto');
    }
    return { ok: true, texto: r.estruturado.texto };
  }

  return {
    pendente: () => pendente,
    estado: () => ({ itens: itens.map((i) => ({ ...i })), pendente }),

    async proximaPergunta() {
      if (pendente) return erro('validacao', 'responda ou pule a pergunta atual antes da próxima');
      const r = await sessao.enviar(preencher(prompt('grill'), { grill: renderGrill() }), { esquema: ESQUEMA_PERGUNTA });
      if (!r.ok) return r;
      const pergunta = primeiraPergunta(r.estruturado?.pergunta ?? '');
      if (pergunta === '') return erro('fora_do_esquema', 'a saída não traz pergunta');
      pendente = pergunta;
      return { ok: true, pergunta };
    },

    async responder(texto) {
      if (!pendente) return erro('validacao', 'não há pergunta pendente');
      if (typeof texto !== 'string' || texto.trim() === '') return erro('validacao', 'resposta vazia');
      return fechar({ pergunta: pendente, resposta: texto.trim() });
    },

    async pularPergunta() {
      if (!pendente) return erro('validacao', 'não há pergunta pendente');
      return fechar({ pergunta: pendente, pulada: true });
    },

    /** Gera spec e plano (2 chamadas estruturadas); só grava se as duas forem válidas. */
    async gerar() {
      const grill = renderGrill();
      const spec = await gerarTexto('spec', { grill });
      if (!spec.ok) return spec;
      const pl = await gerarTexto('plano', { grill, spec: spec.texto });
      if (!pl.ok) return pl;
      await plano.gravarSpec(spec.texto);
      await plano.gravarPlano(pl.texto);
      return { ok: true };
    },
  };
}
