// Executor de tarefas (T064, RF-118 base, RF-129, RNF-107, D-088, D-089, ADR-0006).
// Um agente de execução por projeto, no worktree `harness/<tarefa>` sob `<SDD_HARNESS_HOME>/projetos/<id>/worktrees/`.
// O agente roda por `rodarAgente` (adaptador, ambiente do filho); o git do harness roda por `gitHarness`
// (processo pai). O executor nunca faz push, remote, merge nem gh: o push é só do passo pós-conclusão (T074).
// Depois de cada execução, alterações do agente no plano de controle (`.harness/`) são descartadas e auditadas.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

export class ErroExecutor extends Error {
  constructor(mensagem, codigo, { retentavel = false, detalhes } = {}) {
    super(mensagem);
    this.name = 'ErroExecutor';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.detalhes = detalhes;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel, detalhes: this.detalhes };
  }
}

/** git do harness: `execFile` sem shell, sem prompt interativo. */
export async function gitPadrao(args, { cwd } = {}) {
  return execFileP('git', args, {
    cwd, shell: false, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
}

/** Execução padrão do agente: inicia pelo adaptador e junta a saída do filho. */
export async function rodarAgentePadrao({ adaptador, pedido, retomar = false, aoIniciar }) {
  const handle = await (retomar ? adaptador.retomar(pedido) : adaptador.iniciar(pedido));
  aoIniciar?.(handle);
  const { filho } = handle;
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    filho.stdout?.on('data', (d) => { stdout += d; });
    filho.stderr?.on('data', (d) => { stderr += d; });
    filho.on('error', reject);
    filho.on('close', (codigo) => resolve({ codigo, stdout, stderr }));
  });
}

const PROIBIDOS = ['.harness/'];
const ehProibido = (caminho) => PROIBIDOS.some((p) => caminho === p.replace(/\/$/, '') || caminho.startsWith(p));
const RE_CAMINHO_LONGO = /filename too long|path too long|file name too long/i;

/**
 * @param {{ projetoId:string, repo:string, harnessHome:string, tarefas:object,
 *   auditoria:{acrescentar:Function}, adaptadores:Record<string,object>,
 *   gitHarness?:Function, rodarAgente?:Function, esperar?:Function,
 *   maxRetentativas?:number, recuoBaseMs?:number }} opcoes
 */
export function criarExecutor(opcoes = {}) {
  const { projetoId, repo, harnessHome, tarefas, auditoria, adaptadores = {} } = opcoes;
  for (const [nome, v] of Object.entries({ projetoId, repo, harnessHome, tarefas, auditoria })) {
    if (!v) throw new TypeError(`criarExecutor exige \`${nome}\``);
  }
  const git = opcoes.gitHarness ?? gitPadrao;
  const rodar = opcoes.rodarAgente ?? rodarAgentePadrao;
  const esperar = opcoes.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const maxRetentativas = opcoes.maxRetentativas ?? 2;
  const recuoBaseMs = opcoes.recuoBaseMs ?? 1000;
  let emExecucao = null;
  let corrente = null; // { tarefaId, adaptador, handle } do agente em execução, para parar()

  const worktreeDe = (tarefaId) => join(harnessHome, 'projetos', projetoId, 'worktrees', tarefaId);

  async function prepararWorktree(tarefaId) {
    const dir = worktreeDe(tarefaId);
    const branch = `harness/${tarefaId}`;
    try {
      const { stdout } = await git(['worktree', 'list', '--porcelain'], { cwd: repo });
      const atual = String(stdout ?? '').replace(/\\/g, '/').toLowerCase();
      if (atual.includes(`worktree ${dir.replace(/\\/g, '/').toLowerCase()}`)) return dir;
      await git(['worktree', 'add', '-b', branch, dir, 'HEAD'], { cwd: repo });
    } catch (e) {
      const texto = `${e?.stderr ?? ''} ${e?.message ?? ''}`;
      if (RE_CAMINHO_LONGO.test(texto)) {
        throw new ErroExecutor('caminho longo demais para o git no Windows; rode `git config --global core.longpaths true` e tente de novo', 'caminho_longo', { detalhes: { worktree: dir } });
      }
      throw new ErroExecutor(`não foi possível criar o worktree ${branch}: ${String(e?.stderr || e?.message || e).slice(0, 300)}`, 'worktree_falhou');
    }
    return dir;
  }

  /** Descarta alterações em caminhos proibidos e audita cada uma (`edicao_fora_da_api`). */
  async function descartarProibidos(wt) {
    const { stdout } = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'], { cwd: wt });
    const achados = [];
    for (const item of String(stdout ?? '').split('\0')) {
      if (item.length < 4) continue;
      const estado = item.slice(0, 2);
      const caminho = item.slice(3).replace(/\\/g, '/');
      if (ehProibido(caminho)) achados.push({ caminho, novo: estado === '??' });
    }
    for (const { caminho, novo } of achados) {
      if (novo) await git(['clean', '-f', '-q', '--', caminho], { cwd: wt });
      else await git(['restore', '--source=HEAD', '--staged', '--worktree', '--', caminho], { cwd: wt });
      await auditoria.acrescentar({ tipo: 'edicao_fora_da_api', arquivo: caminho, detectadoPor: 'executor' });
    }
    return achados.map((a) => a.caminho);
  }

  async function executar(tarefaId, { responsavel, prompt, perfil = 'restrito', comandosTeste = [], sessaoId, env, chaveApi } = {}) {
    if (emExecucao) throw new ErroExecutor(`já há um agente em execução neste projeto (${emExecucao})`, 'agente_ocupado');
    emExecucao = tarefaId;
    try {
      const adaptador = adaptadores[responsavel?.agente];
      if (!adaptador) throw new ErroExecutor(`agente '${responsavel?.agente}' sem adaptador`, 'sem_adaptador');
      const wt = await prepararWorktree(tarefaId);
      const atual = await tarefas.ler(tarefaId);
      if (atual.status === 'pendente' || atual.status === 'reprovada') {
        await tarefas.transicionar(tarefaId, 'em_andamento', { ator: 'harness', por: 'executor', motivo: 'início da execução', responsavel });
      }
      const pedido = { repo: wt, cwd: wt, harnessHome, prompt, perfil, comandosTeste, sessaoId, env, chaveApi, modelo: responsavel.modelo };
      let tentativas = 0;
      let classe;
      for (;;) {
        tentativas += 1;
        const saida = await rodar({ adaptador, pedido, retomar: Boolean(sessaoId), aoIniciar: (handle) => { corrente = { tarefaId, adaptador, handle }; } });
        classe = adaptador.classificar(saida);
        if (classe.categoria !== 'transitorio' || tentativas > maxRetentativas) break;
        await esperar(recuoBaseMs * 2 ** (tentativas - 1));
      }
      const descartados = await descartarProibidos(wt);
      return { categoria: classe.categoria, detalhe: classe.detalhe, sessaoId: classe.sessaoId, tentativas, worktree: wt, branch: `harness/${tarefaId}`, descartados };
    } finally {
      emExecucao = null;
      corrente = null;
    }
  }

  /** Para o agente em execução (parar() do adaptador). `false` se não há nenhum. */
  async function parar() {
    if (!corrente) return false;
    await corrente.adaptador.parar(corrente.handle);
    return true;
  }

  return { executar, parar, ocupado: () => emExecucao !== null, emExecucao: () => emExecucao, worktreeDe };
}
