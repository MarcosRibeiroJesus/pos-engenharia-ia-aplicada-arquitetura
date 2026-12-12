// Seleção do próximo agente na troca (T066, RF-119, H4.c, H4.d, D-084).
// Percorre os agentes na ordem escolhida pelo usuário e pula: o que não está selecionado, o que está
// indisponível (`agentes-estado.json.indisponiveis[agente].ate` no futuro; `ate` ausente vale como "sem previsão")
// e o que acabou de esgotar. Se nenhum serve, a tarefa vai a `bloqueada` (motivo `sem_agente_disponivel`) e a
// função devolve `null`; a máquina de troca grava então `resultado: "parado"`. Relógio injetável.
// Só `cota_esgotada` dispara troca: erro transitório é retentado pelo executor e o resto só avisa.

const ACAO = Object.freeze({ cota_esgotada: 'trocar', transitorio: 'retentar' });

/**
 * @param {{ projetoId:string, estadoLocal:object, tarefas:object,
 *   selecionados:()=>string[]|Promise<string[]>, modeloDe?:(agente:string)=>string|Promise<string>,
 *   agora?:()=>number }} opcoes
 */
export function criarSelecaoAgente({ projetoId, estadoLocal, tarefas, selecionados, modeloDe = () => 'padrao', agora = Date.now } = {}) {
  for (const [nome, v] of Object.entries({ projetoId, estadoLocal, tarefas, selecionados })) {
    if (!v) throw new TypeError(`criarSelecaoAgente exige \`${nome}\``);
  }

  async function escolherProximo({ tarefaId, de } = {}) {
    const ordem = [...new Set(await selecionados())];
    const est = (await estadoLocal.carregar(projetoId, 'agentes-estado.json')) ?? {};
    const marcas = est.indisponiveis ?? {};
    const volta = [];
    for (const agente of ordem) {
      if (agente === de?.agente) continue;
      const m = marcas[agente];
      if (m) {
        const ate = m.ate ? Date.parse(m.ate) : Number.NaN;
        if (!(ate <= agora())) { // futuro ou sem previsão
          if (m.ate) volta.push(m.ate);
          continue;
        }
      }
      return { agente, modelo: await modeloDe(agente) };
    }
    const primeiro = volta.sort()[0];
    const motivo = `sem_agente_disponivel: ${primeiro ? `o primeiro agente volta em ${primeiro}` : 'sem previsão de retorno'}`;
    const t = await tarefas.ler(tarefaId);
    if (t.status === 'em_andamento') {
      await tarefas.transicionar(tarefaId, 'bloqueada', {
        ator: 'harness', por: 'selecao-agente', motivo, bloqueio: { motivo, desde: new Date(agora()).toISOString() },
      });
    }
    return null;
  }

  /** H4.d: `trocar` só para cota esgotada; `retentar` para transitório; o resto (auth, desconhecido) `avisar`. */
  const decidirAposFalha = (categoria) => ACAO[categoria] ?? 'avisar';

  return { escolherProximo, decidirAposFalha };
}
