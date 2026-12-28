// Máquina de troca de agente (T065, RF-118, RNF-109, D-084, D-085).
// Passos: handoff → commit → marcar_indisponivel → iniciar_proximo → avisar. Cada passo é idempotente e o
// progresso fica em `execucao.json` (estado local), então uma queda retoma do passo seguinte sem repetir efeitos:
// o handoff é regravado igual, o commit é achado pelo trailer `Harness-Troca: <id>`, a marca de indisponibilidade
// é uma chave fixa, o próximo agente só inicia uma vez e a linha de auditoria tem `id` fixo.
// O commit vai no branch `harness/<tarefa>`; push nunca acontece aqui (é do passo pós-conclusão, T074).
import { gitPadrao } from './executor.js';
import { SECOES_HANDOFF } from './harness-store/contrato.js';

export const PASSOS = Object.freeze(['handoff', 'commit', 'marcar_indisponivel', 'iniciar_proximo', 'avisar']);
const MAX_LINHAS = 200;
const ARQ = 'execucao.json';
const UM = (s) => String(s ?? '').trim() || '-';
const par = (p) => (p ? `${p.agente} (${p.modelo})` : 'a definir');

/** Monta o handoff nas seções do contrato; se passar de 200 linhas, resume as seções mais longas. */
export function montarHandoff({ projetoId, tarefaId, branch, de, para = null, motivo, agora, secoes = {} }) {
  const base = {
    'Projeto e branch': `${projetoId} · ${branch}`,
    Tarefa: tarefaId,
    De: par(de),
    Para: par(para),
    Motivo: motivo,
    'Feito e testado': '-',
    Falta: '-',
    'Arquivos tocados': '-',
    'Comandos de teste e último resultado': '-',
    'Decisões aplicadas': '-',
    'Perguntas abertas': '-',
    Data: new Date(agora).toISOString(),
    ...Object.fromEntries(Object.entries(secoes).filter(([k]) => SECOES_HANDOFF.includes(k))),
  };
  const corpos = Object.fromEntries(SECOES_HANDOFF.map((s) => [s, UM(base[s]).split('\n').map((l) => l.replace(/^##/, '#'))]));
  const total = () => SECOES_HANDOFF.reduce((n, s) => n + 1 + corpos[s].length, 0) + SECOES_HANDOFF.length;
  while (total() > MAX_LINHAS) {
    const maior = SECOES_HANDOFF.filter((s) => corpos[s].length > 3).sort((a, b) => corpos[b].length - corpos[a].length)[0];
    if (!maior) break;
    const excesso = total() - MAX_LINHAS;
    const manter = Math.max(2, corpos[maior].length - excesso - 1);
    corpos[maior] = [...corpos[maior].slice(0, manter), '[resumido: conteúdo acima do limite de 200 linhas]'];
  }
  return `${SECOES_HANDOFF.map((s) => `## ${s}\n${corpos[s].join('\n')}`).join('\n\n')}\n`;
}

/**
 * @param {{ projetoId:string, store:object, auditoria:object, estadoLocal:object,
 *   escolherProximo:(ctx:object)=>Promise<{agente:string,modelo:string}|null>,
 *   iniciar?:(ctx:object)=>Promise<void>, avisar?:(evento:object)=>Promise<void>,
 *   gitHarness?:Function, agora?:()=>number, aposPasso?:(passo:string)=>void|Promise<void> }} opcoes
 */
export function criarMaquinaTroca(opcoes = {}) {
  const { projetoId, store, auditoria, estadoLocal, escolherProximo } = opcoes;
  for (const [nome, v] of Object.entries({ projetoId, store, auditoria, estadoLocal, escolherProximo })) {
    if (!v) throw new TypeError(`criarMaquinaTroca exige \`${nome}\``);
  }
  const git = opcoes.gitHarness ?? gitPadrao;
  const agora = opcoes.agora ?? Date.now;
  const iniciar = opcoes.iniciar ?? (async () => {});
  const avisar = opcoes.avisar ?? (async () => {});
  const aposPasso = opcoes.aposPasso ?? (() => {});
  const eventos = opcoes.eventos ?? null; // barramento interno (eventos.js); o WebSocket da T080 o consome
  const parar = opcoes.parar ?? null;

  const lerExec = async () => (await estadoLocal.carregar(projetoId, ARQ)) ?? {};
  async function salvar(troca) {
    await estadoLocal.salvar(projetoId, ARQ, { ...(await lerExec()), troca });
  }

  async function acharCommit(t) {
    const { stdout } = await git(['log', '-n1', '--format=%H', '-E', `--grep=^Harness-Troca: ${t.id}$`], { cwd: t.worktree });
    return String(stdout ?? '').trim() || null;
  }

  const executores = {
    async handoff(t) {
      await store.escrever('handoff.md', montarHandoff({
        projetoId, tarefaId: t.tarefaId, branch: t.branch, de: t.de, motivo: t.motivo, agora: Date.parse(t.criadaEm), secoes: t.handoff,
      }));
    },
    async commit(t) {
      let hash = await acharCommit(t);
      if (!hash) {
        await git(['add', '-A', '--', '.', ':(exclude).harness'], { cwd: t.worktree });
        // `--no-verify` é seguro aqui (T081): o commit nunca sai do worktree por este caminho; o único push
        // é o passo de integração (integracao.js), que roda o detector de segredos em todo commit ainda não
        // publicado, inclusive este, com diff de merge e binário (test/executor.test.js, bloco T081).
        await git(['commit', '--no-verify', '--allow-empty', '-m', `chore(harness): ${t.tarefaId} trabalho parcial na troca de agente`, '-m', `Harness-Troca: ${t.id}`], { cwd: t.worktree });
        hash = await acharCommit(t);
      }
      t.commit = hash;
    },
    async marcar_indisponivel(t) {
      const est = (await estadoLocal.carregar(projetoId, 'agentes-estado.json')) ?? {};
      const indisponiveis = { ...(est.indisponiveis ?? {}) };
      if (t.motivo === 'redirecionamento') return; // troca pedida pelo usuário: o agente anterior não esgotou
      indisponiveis[t.de.agente] = { ate: t.disponivelEm ?? null, motivo: t.motivo, troca: t.id };
      await estadoLocal.salvar(projetoId, 'agentes-estado.json', { ...est, indisponiveis });
    },
    async iniciar_proximo(t) {
      t.para = t.paraEscolhido ?? (await escolherProximo({ tarefaId: t.tarefaId, de: t.de, motivo: t.motivo, categoria: t.categoria })) ?? null;
      t.resultado = t.para ? 'trocado' : 'parado';
      await salvar(t); // `para` fixo antes de iniciar: a retomada não escolhe outro
      if (t.para) await iniciar({ tarefaId: t.tarefaId, para: t.para, worktree: t.worktree, branch: t.branch, trocaId: t.id });
    },
    async avisar(t) {
      // RF-120: troca e parada geram aviso; o evento sai com a hora do relógio injetado, logo após a classificação
      if (eventos && !t.avisoEmitido) {
        eventos.emitir('troca', { anterior: t.de, proximo: t.para ?? null, tarefa: t.tarefaId, motivo: t.motivo, resultado: t.resultado, trocaId: t.id });
        t.avisoEmitido = true;
        await salvar(t); // a retomada não emite de novo
      }
      if (t.para) await avisar({ tipo: 'troca', tarefa: t.tarefaId, anterior: t.de, proximo: t.para, motivo: t.motivo, trocaId: t.id, em: new Date(agora()).toISOString() });
      const ja = (await auditoria.ler()).eventos.some((e) => e.id === t.id);
      if (!ja) {
        await auditoria.acrescentar({
          id: t.id, tipo: t.motivo === 'redirecionamento' ? 'redirecionamento' : 'troca', tarefa: t.tarefaId, de: t.de, para: t.para, motivo: t.motivo,
          categoria_detectada: t.categoria, versao_cli: t.versaoCli ?? null,
          ...(t.disponivelEm ? { disponivelEm: t.disponivelEm } : {}),
          ...(t.commit ? { commit: t.commit } : {}),
          passos_concluidos: [...PASSOS], resultado: t.resultado,
        });
      }
    },
  };

  async function percorrer(t) {
    for (const passo of PASSOS) {
      if (t.passos_concluidos.includes(passo)) continue;
      await executores[passo](t);
      t.passos_concluidos.push(passo);
      await salvar(t);
      await aposPasso(passo);
    }
    t.concluida = true;
    await salvar(t);
    return { resultado: t.resultado, passos_concluidos: [...t.passos_concluidos], para: t.para ?? null, commit: t.commit ?? null, trocaId: t.id };
  }

  async function trocar({ tarefaId, worktree, branch, de, motivo, categoria = 'cota', versaoCli = null, disponivelEm, handoff = {}, paraEscolhido = null } = {}) {
    for (const [k, v] of Object.entries({ tarefaId, worktree, branch, de, motivo })) if (!v) throw new TypeError(`trocar exige \`${k}\``);
    const atual = (await lerExec()).troca;
    if (atual && !atual.concluida) throw new Error(`troca ${atual.id} em andamento: use retomar()`);
    const criada = agora();
    const t = {
      id: `troca-${tarefaId}-${criada}`, tarefaId, worktree, branch, de, motivo, categoria, versaoCli, disponivelEm, handoff, paraEscolhido,
      criadaEm: new Date(criada).toISOString(), passos_concluidos: [], concluida: false,
    };
    await salvar(t);
    return percorrer(t);
  }

  /**
   * RF-121 / H5.c: o usuário muda o responsável de uma tarefa em andamento. Pede `parar()` ao agente atual
   * e passa pela mesma máquina de troca (handoff, commit, iniciar, aviso), com motivo `redirecionamento`.
   */
  async function redirecionar({ tarefaId, worktree, branch, de, para, handoff = {} } = {}) {
    if (!parar) throw new TypeError('redirecionar exige `parar` injetado (parar() do agente atual)');
    for (const [k, v] of Object.entries({ tarefaId, worktree, branch, de, para })) if (!v) throw new TypeError(`redirecionar exige \`${k}\``);
    const atual = (await lerExec()).troca;
    if (atual && !atual.concluida) throw new Error(`troca ${atual.id} em andamento: use retomar()`);
    await parar({ tarefaId, agente: de.agente, de });
    return trocar({ tarefaId, worktree, branch, de, motivo: 'redirecionamento', categoria: 'manual', handoff, paraEscolhido: para });
  }

  /** Retoma a troca interrompida; `null` se não há nenhuma pendente. */
  async function retomar() {
    const t = (await lerExec()).troca;
    if (!t || t.concluida) return null;
    return percorrer(t);
  }

  return { trocar, redirecionar, retomar, pendente: async () => { const t = (await lerExec()).troca; return t && !t.concluida ? t : null; } };
}
