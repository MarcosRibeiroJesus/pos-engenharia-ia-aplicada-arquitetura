// Passo pós-conclusão (T074, RF-130, RF-129, D-090, D-092, Art. IV, ADR-0006).
// Depois de `concluida`, o HARNESS (processo pai, ambiente normal; nunca `ambienteDoFilho()`) publica
// só o commit avaliado no branch da tarefa (`push <remoto> <commit>:refs/heads/harness/<tarefa>`) e
// abre o PR com `gh pr create`. Nunca merge, nunca `--force`, nunca outro branch. Idempotente: o estado
// de cada passo fica na tarefa (`integracao: { push, pr, urlPr? }`) e a repetição retoma do passo que
// falhou; antes de criar o PR procura um PR aberto do mesmo branch. Falha remota NÃO desfaz `concluida`:
// grava `integracao` com `resultado: "falhou"` e `retentavel`, e emite o aviso.
// Antes do push, o detector de segredos do harness varre tudo o que o push publicaria (todos os commits
// alcançáveis pelo commit avaliado que o remoto ainda não tem, com diff de merge e binário como texto),
// porque o commit da troca de agente (T065) usa `--no-verify` e pula os hooks do projeto, inclusive a
// detecção de segredos. Este é o único caminho de publicação do harness (T081, test/executor.test.js).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { gitPadrao } from './executor.js';
import { ErroTarefa } from './tarefas.js';
import { detectarSegredos } from './harness-store/segredos.js';
import { semCredencial } from './projetos.js';

const execFileP = promisify(execFile);
const RE_ID = /^T-[0-9]{3,5}$/;
const RE_REMOTO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const RE_BRANCH_BASE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;
const RE_SHA = /^[0-9a-f]{40}$/;
// o commit avaliado tem de ser um SHA (abreviado ou não) com ao menos 7 hex, como o contrato do store;
// vazio ou curto faria o `startsWith` aceitar qualquer ponta e publicar um commit não avaliado.
const RE_SHA_AVALIADO = /^[0-9a-f]{7,40}$/;
const MAX_CORPO_PR = 8000;
const EM_CURSO = new Set(); // por processo: `${repo}\0${tarefa}` (a rota cria uma instância por pedido)

export class ErroIntegracao extends Error {
  constructor(mensagem, codigo, { retentavel = false, detalhes } = {}) {
    super(mensagem);
    this.name = 'ErroIntegracao';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.detalhes = detalhes;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel, detalhes: this.detalhes };
  }
}

/** `gh` do harness: `execFile` sem shell e sem prompt interativo, com a credencial do próprio `gh`. */
export async function ghPadrao(args, { cwd } = {}) {
  return execFileP('gh', args, {
    cwd, shell: false, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
  });
}

/** Mensagem de erro sem credencial: redator da T041 e, por garantia, o detector de segredos. */
export function redigirErro(e) {
  const bruto = `${e?.stderr ?? ''} ${e?.message ?? e ?? ''}`.replace(/\s+/g, ' ').trim();
  const texto = semCredencial(bruto).slice(0, 1500);
  return detectarSegredos(texto).length ? '[erro redigido: a mensagem continha uma possível credencial]' : texto || 'erro desconhecido';
}

/** Só o que entra no remoto: mensagens (recuadas 4 espaços pelo `%w`) e linhas acrescentadas (`+`); sem as removidas. */
export function textoPublicado(logPatch) {
  return String(logPatch ?? '').split('\n').filter((l) => !(l.startsWith('-') || l.startsWith('---'))).join('\n');
}

function corpoDoPr(tarefa) {
  const v = tarefa.validacao;
  const montar = (comEvidencia) => [
    `Tarefa ${tarefa.id}: ${tarefa.titulo}`,
    '',
    `Commit avaliado: ${v.commit}`,
    `Validador: ${v.validador?.agente}/${v.validador?.modelo} em ${v.data}`,
    '',
    '## Testes',
    ...v.testes.map((t) => `- \`${t.comando}\`: código ${t.codigo}`),
    '',
    '## Critérios',
    ...v.criterios.map((c) => `- ${c.id}: ${c.atendido ? 'atendido' : 'não atendido'}${comEvidencia ? ` · ${c.evidencia}` : ''}`),
    ...(comEvidencia ? [] : ['', '_Evidências omitidas: o texto continha uma possível credencial._']),
    '',
    'PR aberto automaticamente pelo harness depois da conclusão validada (RF-130). O merge é sempre do usuário.',
  ].join('\n').slice(0, MAX_CORPO_PR);
  const completo = montar(true);
  return detectarSegredos(completo).length ? montar(false) : completo;
}

/**
 * @param {{ store:object, tarefas:object, plano:{aprovacaoValida:Function}, auditoria:{acrescentar:Function},
 *   repo:string, remoto?:string, gitHarness?:Function, gh?:Function, obterBase?:()=>Promise<string>,
 *   avisar?:(aviso:object)=>Promise<void> }} opcoes
 */
export function criarIntegracao(opcoes = {}) {
  const { store, tarefas, plano, auditoria, repo } = opcoes;
  for (const [nome, v] of Object.entries({ store, tarefas, plano, auditoria, repo })) {
    if (!v) throw new TypeError(`criarIntegracao exige \`${nome}\``);
  }
  const remoto = opcoes.remoto ?? 'origin';
  if (!RE_REMOTO.test(remoto)) throw new TypeError('remoto inválido');
  // O git e o gh do harness rodam no processo pai: nenhuma chamada recebe `env` (nunca o do filho).
  const git = opcoes.gitHarness ?? gitPadrao;
  const gh = opcoes.gh ?? ghPadrao;
  const avisar = opcoes.avisar ?? (async () => {});
  const obterBase = opcoes.obterBase ?? (async () => String((await git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: repo })).stdout ?? '').trim());

  async function lerCru(id) {
    const txt = await store.ler(`tasks/${id}.json`);
    if (txt === null) throw new ErroTarefa(`tarefa ${id} não encontrada`, 'nao_encontrada');
    return JSON.parse(txt);
  }

  /** Grava o estado dos passos na tarefa, sob o lock do store, só se ela continuar `concluida`. */
  async function gravarEstado(id, integracao) {
    await store.atualizar(async ({ ler }) => {
      const txt = await ler(`tasks/${id}.json`);
      const t = txt === null ? null : JSON.parse(txt);
      if (!t || t.status !== 'concluida') return [];
      return [[`tasks/${id}.json`, { ...t, integracao }]];
    });
  }

  async function registrar(base, passo, extra) {
    try {
      await auditoria.acrescentar({ tipo: 'integracao', ...base, passo, ...extra });
    } catch { /* a auditoria nunca desfaz o passo nem a conclusão; o aviso abaixo continua */ }
  }

  async function falha(base, estado, passo, erro, retentavel) {
    estado[passo] = 'falhou';
    await gravarEstado(base.tarefa, estado);
    await registrar(base, passo, { resultado: 'falhou', retentavel, erro });
    try {
      await avisar({ tipo: 'integracao', tarefa: base.tarefa, passo, erro, retentavel, acao: `POST /api/tarefas/${base.tarefa}/integrar` });
    } catch { /* aviso é melhor esforço */ }
    return { passo, resultado: 'falhou', erro };
  }

  async function passoPush(base, estado, commit) {
    let publicado;
    try {
      // `-m`: diff de merge contra cada pai (o padrão do log omite o que a resolução introduz);
      // `--text`: binário vira texto para o detector; `--no-textconv`/`--no-ext-diff`: sem filtro do repositório (T081).
      const { stdout } = await git(['log', '-p', '-m', '--text', '--no-color', '--no-ext-diff', '--no-textconv', '--format=commit %H%n%w(0,4,4)%B', commit, '--not', `--remotes=${remoto}`], { cwd: repo });
      publicado = textoPublicado(stdout);
    } catch (e) {
      return falha(base, estado, 'push', `não foi possível ler o que seria publicado: ${redigirErro(e)}`, true);
    }
    const achados = detectarSegredos(publicado);
    if (achados.length) {
      const padroes = [...new Set(achados.map((a) => a.padrao))].join(', ');
      return falha(base, estado, 'push', `push recusado: segredo detectado no que seria publicado (padrões: ${padroes}); remova o segredo do histórico do branch e valide de novo`, false);
    }
    try {
      await git(['push', remoto, `${commit}:refs/heads/${base.branch}`], { cwd: repo });
    } catch (e) {
      return falha(base, estado, 'push', redigirErro(e), true);
    }
    estado.push = 'ok';
    await gravarEstado(base.tarefa, estado);
    await registrar(base, 'push', { resultado: 'ok' });
    return null;
  }

  async function passoPr(base, estado, tarefa) {
    let url = null;
    try {
      const { stdout } = await gh(['pr', 'list', '--head', base.branch, '--state', 'open', '--json', 'url'], { cwd: repo });
      const lista = JSON.parse(String(stdout || '[]'));
      url = Array.isArray(lista) ? (lista.map((p) => p?.url).find((u) => typeof u === 'string' && /^https:\/\/\S+$/.test(u)) ?? null) : null;
      if (!url) {
        const destino = await obterBase();
        if (!RE_BRANCH_BASE.test(destino) || destino === base.branch || destino.startsWith('harness/')) {
          throw new ErroIntegracao(`branch de origem do PR inválido ou indefinido: '${destino}'`, 'sem_base', { retentavel: true });
        }
        const r = await gh(['pr', 'create', '--head', base.branch, '--base', destino,
          '--title', `${tarefa.id}: ${tarefa.titulo}`.slice(0, 200), '--body', corpoDoPr(tarefa)], { cwd: repo });
        url = String(r.stdout ?? '').split(/\r?\n/).map((l) => l.trim()).reverse().find((l) => /^https:\/\/\S+$/.test(l)) ?? null;
        if (!url) throw new ErroIntegracao('gh pr create não devolveu a URL do PR', 'pr_sem_url', { retentavel: true });
      }
    } catch (e) {
      return falha(base, estado, 'pr', redigirErro(e), true);
    }
    estado.pr = 'ok';
    estado.urlPr = url.slice(0, 500);
    await gravarEstado(base.tarefa, estado);
    await registrar(base, 'pr', { resultado: 'ok', urlPr: estado.urlPr });
    return { passo: 'pr', resultado: 'ok', urlPr: estado.urlPr };
  }

  /**
   * @param {string} id
   * @param {{ origem?: 'automatico'|'repetir' }} [p]
   * @returns {Promise<{ passo:'push'|'pr'|'nenhum', resultado:'ok'|'falhou'|'ja_integrada', urlPr?:string, erro?:string }>}
   */
  async function integrar(id, { origem = 'automatico' } = {}) {
    if (!RE_ID.test(id)) throw new ErroTarefa('id de tarefa inválido', 'id_invalido');
    if (!['automatico', 'repetir'].includes(origem)) throw new TypeError('origem inválida');
    const chave = `${repo}\0${id}`;
    if (EM_CURSO.has(chave)) throw new ErroIntegracao(`a integração de ${id} já está em andamento`, 'lock_ocupado', { retentavel: true });
    EM_CURSO.add(chave);
    try {
      // 1) só `concluida` publica; 2) a aprovação do plano vale agora; 3) a validação satisfaz o RF-124 agora.
      if ((await lerCru(id)).status !== 'concluida') {
        throw new ErroTarefa(`a integração exige a tarefa concluida`, 'transicao_invalida');
      }
      if (!(await plano.aprovacaoValida())) {
        throw new ErroTarefa('a aprovação do plano não vale mais: o plano mudou depois da aprovação', 'sem_aprovacao', ['plano_alterado']);
      }
      const tarefa = await tarefas.ler(id); // autocorreção do RF-125: validação insuficiente volta a em_validacao
      if (tarefa.status !== 'concluida') throw new ErroTarefa('a validação da tarefa não satisfaz mais o RF-124', 'transicao_invalida', ['validacao_insuficiente']);
      const estado = { push: tarefa.integracao?.push ?? null, pr: tarefa.integracao?.pr ?? null, ...(tarefa.integracao?.urlPr ? { urlPr: tarefa.integracao.urlPr } : {}) };
      if (estado.push === 'ok' && estado.pr === 'ok') {
        return { passo: 'nenhum', resultado: 'ja_integrada', ...(estado.urlPr ? { urlPr: estado.urlPr } : {}) };
      }
      // 4) a ponta do branch da tarefa é exatamente o commit avaliado.
      const branch = `harness/${id}`;
      let ponta = '';
      try {
        ponta = String((await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], { cwd: repo })).stdout ?? '').trim();
      } catch { ponta = ''; }
      const avaliado = String(tarefa.validacao.commit);
      if (!RE_SHA_AVALIADO.test(avaliado) || !RE_SHA.test(ponta) || !ponta.startsWith(avaliado)) {
        throw new ErroTarefa(`a ponta de ${branch} não é o commit avaliado`, 'transicao_invalida', ['commit_nao_validado']);
      }
      const base = { tarefa: id, branch, origem, commit: ponta };
      if (estado.push !== 'ok') {
        const r = await passoPush(base, estado, ponta);
        if (r) return r;
      }
      return await passoPr(base, estado, tarefa);
    } finally {
      EM_CURSO.delete(chave);
    }
  }

  return { integrar };
}
