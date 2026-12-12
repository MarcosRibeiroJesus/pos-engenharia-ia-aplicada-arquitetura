// Rotas de agentes e execução (T068, RF-116, RF-118, RF-121, RF-129, H4.a, RNF-103, D-089, D-093).
// Escolher agentes e ordem (`.harness/config.json`), delegar, iniciar, parar, redirecionar, confirmar comandos
// de teste, concluir (gate + avaliação + passo pós-conclusão) e o perfil amplo por projeto.
// Pontos que não se negociam:
// - corpo validado por lista de permissão: caminho, branch, remoto, commit e comando de agente nunca vêm da
//   requisição (worktree e branch vêm do executor; commit do HEAD do worktree; prompt da própria tarefa);
// - o perfil amplo só liga com `confirmar === true`, fica no estado local do projeto e na auditoria
//   (`perfil_amplo`); ele só muda o argv do adaptador: o ambiente do filho continua `ambienteDoFilho()`;
// - sem sandbox na 0.9 (D-093): o aviso lista os vetores residuais do ADR-0007;
// - ao agente só vão comandos de teste já confirmados pelo usuário (ADR-0005);
// - git, gh e agentes rodam por `execFile`/`spawn` com `shell: false`.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { criarStore } from './harness-store/index.js';
import { criarAuditoria } from './auditoria.js';
import { criarPlano } from './plano.js';
import { criarTarefas } from './tarefas.js';
import { criarExecutor } from './executor.js';
import { criarMaquinaTroca } from './maquina-troca.js';
import { criarSelecaoAgente } from './selecao-agente.js';
import { criarTestesConfirmados } from './testes-confirmados.js';
import { criarGateConclusao, lerHeadGit } from './gate-conclusao.js';
import { criarAvaliadorCriterios, criarConclusao } from './avaliacao-criterios.js';
import { criarIntegracao } from './integracao.js';
import { criarBarramento } from './eventos.js';
import { criarObservadorTarefas } from './observador-tarefas.js';
import { criarMotorCli } from './motor-chat/motor-cli.js';
import { criarAdaptadorClaude } from './adaptadores/claude-code.js';
import { criarAdaptadorCodex } from './adaptadores/codex.js';
import { criarAdaptadorAntigravity } from './adaptadores/antigravity.js';
import { criarAdaptadorCopilot } from './adaptadores/copilot.js';
import { nomeSeguro } from './estado-projeto.js';
import { ErroRota, lerCorpo, traduzirErro } from './rotas-harness.js';
import { rota } from './tabela-rotas.js';

const DONO = 'servidor-ui';
const AGENTES = Object.freeze(['claude-code', 'codex', 'antigravity', 'copilot']);
const RE_MODELO = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
const ARQ_ESTADO = 'agentes-estado.json';

/** Aviso mostrado na habilitação do perfil amplo (D-093, MA-P9; vetores do ADR-0007). */
export const AVISO_PERFIL_AMPLO = Object.freeze({
  titulo: 'Perfil amplo: o agente roda sem a lista de permissão do perfil restrito',
  sandbox: 'Sem sandbox na versão 0.9 (D-093): o agente roda com o mesmo usuário do sistema operacional, sem isolamento no nível do SO. O ambiente do processo continua neutralizado (ambienteDoFilho), mas isso não fecha os vetores abaixo.',
  vetores: Object.freeze([
    'Recolocar o credential.helper (git -c credential.helper=..., GIT_CONFIG_NOSYSTEM=0): usa o cofre de credenciais do sistema (GCM no Windows, keychain no macOS, libsecret ou credential-cache no Linux) e publica no remoto.',
    'Chave SSH em disco (ssh -i ~/.ssh/..., GIT_SSH_COMMAND redefinido) ou o agente SSH do usuário (pipe do OpenSSH no Windows, agente do launchd no macOS).',
    'Arquivo de credencial em texto (~/.git-credentials) lido direto do diretório do usuário.',
    'Login do gh (GH_CONFIG_DIR original ou hosts.yml lido direto, ou o cofre do sistema): abre PR ou publica sem passar pelo gate de conclusão.',
    'Servidor MCP com escrita no GitHub, quando o CLI do agente não tem flag para desligar o MCP.',
  ]),
  efeito: 'Quem decide contornar o ambiente de propósito pode publicar um push ou PR não validado no remoto do usuário; nunca um merge, pois a proteção de branch do remoto continua valendo. A habilitação fica na auditoria (perfil_amplo).',
});

const exigirCampos = (corpo, permitidos) => {
  const extras = Object.keys(corpo).filter((k) => !permitidos.includes(k));
  if (extras.length) throw new ErroRota(`campo não aceito: ${extras.join(', ')}`, 'campo_desconhecido', 400);
};
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function montarPrompt(tarefa, handoff) {
  return [
    `Tarefa ${tarefa.id}: ${tarefa.titulo}`,
    '',
    tarefa.descricao ?? '',
    '',
    'Critérios de aceite:',
    ...tarefa.criterios.map((c) => `- ${c.id}: ${c.texto}`),
    '',
    'Trabalhe só neste worktree e faça commit do que estiver pronto. Não faça push, não abra PR e não faça merge: o harness publica depois da validação. Não edite a pasta .harness/.',
    ...(handoff ? ['', 'Handoff da troca de agente (continue de onde o anterior parou):', handoff] : []),
  ].join('\n');
}

/** Rotas deste módulo (T081): o servidor só despacha o que está aqui. */
export const ROTAS = Object.freeze([
  rota('GET', '/api/execucao'),
  rota('GET', '/api/execucao/agentes'),
  rota('GET', '/api/execucao/perfil-amplo'),
  rota('POST', '/api/execucao/agentes'),
  rota('POST', '/api/execucao/perfil-amplo'),
  rota('POST', '/api/execucao/testes/confirmar'),
  rota('POST', '/api/tarefas/T-001/delegar', /^\/api\/tarefas\/T-[0-9]{3,5}\/(delegar|iniciar|parar|redirecionar|concluir)$/),
]);

/**
 * @param {{ obterRaiz: () => string, estadoLocal: object, harnessHome: string, integracao?: object,
 *   execucao?: { adaptadores?: Record<string,object>, rodarAgente?: Function, gitHarness?: Function,
 *     eventos?: object, motorPrincipal?: object, execFileTestes?: Function, lerHead?: Function,
 *     agora?: () => number, avisar?: Function } }} o
 */
export function criarRotasExecucao({ obterRaiz, estadoLocal, harnessHome, integracao = {}, execucao = {} } = {}) {
  for (const [n, v] of Object.entries({ obterRaiz, estadoLocal, harnessHome })) if (!v) throw new TypeError(`criarRotasExecucao exige \`${n}\``);
  const agora = execucao.agora ?? Date.now;
  const eventos = execucao.eventos ?? criarBarramento({ agora });
  const adaptadores = execucao.adaptadores ?? {
    'claude-code': criarAdaptadorClaude(), codex: criarAdaptadorCodex(),
    antigravity: criarAdaptadorAntigravity(), copilot: criarAdaptadorCopilot(),
  };
  const lerHead = execucao.lerHead ?? lerHeadGit;
  const projetos = new Map();

  function projetoAtivo() {
    const projetoId = estadoLocal.ativoId();
    if (!projetoId) throw new ErroRota('nenhum projeto ativo: ative um projeto antes', 'sem_projeto_ativo', 409);
    return projetoId;
  }

  /** Um contexto por projeto e raiz: o executor guarda o agente em execução entre pedidos. */
  function contexto() {
    const projetoId = projetoAtivo();
    const raiz = obterRaiz();
    const chave = `${projetoId}\0${raiz}`;
    if (projetos.has(chave)) return projetos.get(chave);
    const dirHarness = join(raiz, '.harness');
    const auditoria = criarAuditoria({ dirHarness, dono: DONO, ...(execucao.gitAuditoria ? { git: execucao.gitAuditoria } : {}), ...(execucao.agora ? { agora } : {}) });
    const store = criarStore({ dirHarness, dono: DONO, auditar: auditoria.auditarSobLock, ...(execucao.agora ? { agora } : {}) });
    const plano = criarPlano({ store, ...(execucao.agora ? { agora } : {}) });
    const c = { projetoId, raiz, dirHarness, auditoria, store, plano, corrida: null, fim: Promise.resolve() };
    const lerConfig = async () => {
      const t = await store.ler('config.json');
      if (t === null) return null;
      try { return JSON.parse(t); } catch { return null; }
    };
    c.lerConfig = lerConfig;
    const ehPrincipal = async ({ agente, modelo } = {}) => {
      const p = (await lerConfig())?.papeis?.principal;
      return Boolean(p) && p.agente === agente && p.modelo === modelo;
    };
    c.ehPrincipal = ehPrincipal;
    c.tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal,
      aoMudar: (t) => eventos.emitir('tarefa', { tarefa: t.id, status: t.status, agente: t.responsavel?.agente ?? null }),
      ...(execucao.agora ? { agora } : {}) });
    c.observador = execucao.observador === false ? null : criarObservadorTarefas({ tarefas: c.tarefas, dirHarness, ...(execucao.observadorOpcoes ?? {}) });
    c.observador?.iniciar();
    c.testes = criarTestesConfirmados({ store, ...(execucao.execFileTestes ? { execFile: execucao.execFileTestes } : {}) });
    c.executor = criarExecutor({
      projetoId: nomeSeguro(projetoId), repo: raiz, harnessHome, tarefas: c.tarefas, auditoria, adaptadores,
      ...(execucao.gitHarness ? { gitHarness: execucao.gitHarness } : {}),
      ...(execucao.rodarAgente ? { rodarAgente: execucao.rodarAgente } : {}),
      ...(execucao.esperar ? { esperar: execucao.esperar } : {}),
    });
    const selecionados = async () => {
      const cfg = await lerConfig();
      const escolhidos = cfg?.agentes ?? [];
      return (cfg?.fallback ?? escolhidos).filter((a) => escolhidos.includes(a));
    };
    c.selecionados = selecionados;
    c.modeloDe = async (agente) => (await lerConfig())?.papeis?.execucao?.find((e) => e.agente === agente)?.modelo ?? 'padrao';
    c.selecao = criarSelecaoAgente({ projetoId, estadoLocal, tarefas: c.tarefas, selecionados, modeloDe: c.modeloDe, agora });
    c.maquina = criarMaquinaTroca({
      projetoId, store, auditoria, estadoLocal, agora, eventos,
      ...(execucao.gitHarness ? { gitHarness: execucao.gitHarness } : {}),
      ...(execucao.avisar ? { avisar: execucao.avisar } : {}),
      escolherProximo: (ctx) => c.selecao.escolherProximo(ctx),
      parar: async () => { if (c.corrida) c.corrida.parada = 'redirecionamento'; await c.executor.parar(); },
      iniciar: async ({ tarefaId, para }) => {
        await c.tarefas.delegar(tarefaId, para);
        lancar(c, tarefaId, para, { retomada: true });
      },
    });
    projetos.set(chave, c);
    return c;
  }

  const exigirInicializado = (c) => {
    if (!existsSync(c.dirHarness)) throw new ErroRota('o projeto ainda não tem .harness/: inicialize com confirmação', 'nao_inicializado', 409);
  };

  /**
   * Bloqueia a tarefa com o motivo gravado no disco, não só no evento ao vivo (quem recarrega a tela lê o disco).
   * Falha ANTES de o agente iniciar (worktree, CLI, store) pega a tarefa ainda `pendente`/`reprovada`: segue o
   * caminho da tabela da spec, `→ em_andamento` (harness, ao iniciar o agente; RF-115 continua valendo) e
   * `→ bloqueada`, e audita uma linha `troca` com `para: null` e `resultado: "falhou"` (parada sem próximo agente).
   */
  async function bloquear(c, tarefaId, motivo, { categoria } = {}) {
    const desde = () => new Date(agora()).toISOString();
    try {
      let t = await c.tarefas.ler(tarefaId);
      const antesDoInicio = t.status === 'pendente' || t.status === 'reprovada';
      if (antesDoInicio && t.responsavel) {
        t = await c.tarefas.transicionar(tarefaId, 'em_andamento', { ator: 'harness', por: 'execucao', motivo: 'início da execução', responsavel: t.responsavel });
      }
      if (t.status === 'em_andamento') {
        // A linha de auditoria vem antes do estado visível: quem vê `bloqueada` já encontra o registro.
        if (antesDoInicio) {
          try {
            await c.auditoria.acrescentar({
              tipo: 'troca', tarefa: tarefaId, de: t.responsavel, para: null, motivo: motivo.slice(0, 200),
              categoria_detectada: String(categoria ?? 'falha_no_inicio').slice(0, 60), versao_cli: null,
              passos_concluidos: ['avisar'], resultado: 'falhou',
            });
          } catch { /* auditoria indisponível não impede gravar o bloqueio */ }
        }
        await c.tarefas.transicionar(tarefaId, 'bloqueada', { ator: 'harness', por: 'execucao', motivo, bloqueio: { motivo, desde: desde() } });
      }
    } catch { /* a tarefa pode ter mudado de estado por outro caminho */ }
    eventos.emitir('agente', { tarefa: tarefaId, situacao: 'bloqueada', motivo });
  }

  async function rodar(c, corrida, responsavel, retomada) {
    const { tarefaId } = corrida;
    const tarefa = await c.tarefas.ler(tarefaId);
    const est = (await estadoLocal.carregar(c.projetoId, ARQ_ESTADO)) ?? {};
    const perfil = est.perfil_amplo?.habilitado === true ? 'amplo' : 'restrito';
    const { confirmados } = await c.testes.classificar(tarefa.testes ?? []);
    const handoff = retomada ? await c.store.ler('handoff.md') : null;
    eventos.emitir('agente', { tarefa: tarefaId, situacao: 'iniciado', agente: responsavel.agente, perfil });
    const r = await c.executor.executar(tarefaId, { responsavel, prompt: montarPrompt(tarefa, handoff), perfil, comandosTeste: confirmados });
    if (corrida.parada === 'redirecionamento') return; // a máquina de troca assume daqui
    if (corrida.parada === 'usuario') return bloquear(c, tarefaId, 'parada pelo usuário');
    if (r.categoria === 'ok') {
      await c.tarefas.transicionar(tarefaId, 'em_validacao', { ator: 'harness', por: 'execucao', motivo: 'o agente terminou' });
      eventos.emitir('agente', { tarefa: tarefaId, situacao: 'em_validacao', agente: responsavel.agente });
      return undefined;
    }
    if (c.selecao.decidirAposFalha(r.categoria) === 'trocar') {
      await c.maquina.trocar({ tarefaId, worktree: r.worktree, branch: r.branch, de: responsavel, motivo: 'cota_esgotada', categoria: 'cota' });
      return undefined;
    }
    return bloquear(c, tarefaId, `agente_${r.categoria}: sem troca automática`);
  }

  /** Inicia em segundo plano; corridas do mesmo projeto se encadeiam (o executor só aceita um agente). */
  function lancar(c, tarefaId, responsavel, { retomada = false } = {}) {
    const corrida = { tarefaId, parada: null };
    const anterior = c.fim;
    c.corrida = corrida;
    c.fim = (async () => {
      await anterior.catch(() => {});
      try {
        await rodar(c, corrida, responsavel, retomada);
      } catch (e) {
        await bloquear(c, tarefaId, `falha na execução: ${e?.codigo ?? e?.name ?? 'erro'}`, { categoria: e?.codigo ?? e?.name });
      }
    })();
    return corrida;
  }

  async function agentesEscolhidos(c) {
    const cfg = await c.lerConfig();
    if (!cfg) return [];
    const ordem = await c.selecionados();
    return Promise.all(ordem.map(async (agente, i) => ({ agente, ordem: i + 1, modelo: await c.modeloDe(agente), selecionado: true })));
  }

  /** Estado real de cada agente escolhido (H6.c): lê `agentes-estado.json`, a mesma fonte da seleção e da troca. */
  async function estadoDosAgentes(c) {
    const est = (await estadoLocal.carregar(c.projetoId, ARQ_ESTADO)) ?? {};
    const marcas = est.indisponiveis ?? {};
    return (await agentesEscolhidos(c)).map((a) => {
      const m = ehObjeto(marcas[a.agente]) ? marcas[a.agente] : null;
      if (!m) return { ...a, estado: 'conectado' };
      const ate = typeof m.ate === 'string' ? Date.parse(m.ate) : Number.NaN;
      if (ate <= agora()) return { ...a, estado: 'conectado' }; // o prazo passou
      if (m.motivo === 'cota_esgotada') return { ...a, estado: 'cota_esgotada', ate: Number.isNaN(ate) ? null : m.ate };
      return { ...a, estado: 'indisponivel', motivo: typeof m.motivo === 'string' ? m.motivo : 'sem_previsao' };
    });
  }

  /** Últimas trocas e redirecionamentos da auditoria (só leitura, no máximo 20). */
  async function ultimasTrocas(c) {
    const { eventos: lista } = await c.auditoria.ler();
    return lista.filter((e) => e.tipo === 'troca' || e.tipo === 'redirecionamento').slice(-20)
      .map((e) => ({ id: e.id, tipo: e.tipo, tarefa: e.tarefa, de: e.de ?? null, para: e.para ?? null, motivo: e.motivo ?? null, resultado: e.resultado ?? null, ...(e.disponivelEm ? { disponivelEm: e.disponivelEm } : {}) }));
  }

  async function estadoPerfil(c) {
    const est = (await estadoLocal.carregar(c.projetoId, ARQ_ESTADO)) ?? {};
    return { habilitado: est.perfil_amplo?.habilitado === true, ...(est.perfil_amplo?.em ? { em: est.perfil_amplo.em } : {}), aviso: AVISO_PERFIL_AMPLO };
  }

  async function perfilAmplo(c, corpo) {
    exigirInicializado(c);
    exigirCampos(corpo, ['acao', 'confirmar']);
    if (!['habilitar', 'desabilitar'].includes(corpo.acao)) throw new ErroRota('acao deve ser habilitar ou desabilitar', 'validacao', 400);
    const habilitar = corpo.acao === 'habilitar';
    if (habilitar && corpo.confirmar !== true) {
      throw Object.assign(new ErroRota('habilitar o perfil amplo exige confirmação explícita depois de ler o aviso', 'confirmacao_necessaria', 400), { detalhes: AVISO_PERFIL_AMPLO });
    }
    const est = (await estadoLocal.carregar(c.projetoId, ARQ_ESTADO)) ?? {};
    if ((est.perfil_amplo?.habilitado === true) === habilitar) return estadoPerfil(c); // idempotente, sem nova linha
    const linha = { id: `perfil_amplo-${agora()}`, tipo: 'perfil_amplo', projeto: c.projetoId, habilitadoPor: 'usuario', acao: corpo.acao };
    const gravar = () => estadoLocal.salvar(c.projetoId, ARQ_ESTADO, { ...est, perfil_amplo: { habilitado: habilitar, em: new Date(agora()).toISOString(), por: 'usuario' } });
    // Falha na direção segura: habilitar audita antes de gravar; desabilitar grava antes de auditar.
    if (habilitar) { await c.auditoria.acrescentar(linha); await gravar(); } else { await gravar(); await c.auditoria.acrescentar(linha); }
    return estadoPerfil(c);
  }

  async function exigirSelecionado(c, agente) {
    if (!AGENTES.includes(agente)) throw new ErroRota('agente inválido', 'agente_invalido', 400);
    if (!(await c.selecionados()).includes(agente)) throw new ErroRota(`o agente ${agente} não está entre os escolhidos`, 'agente_nao_selecionado', 409);
  }

  async function paraPar(c, para) {
    if (!ehObjeto(para)) throw new ErroRota('informe `para` com o agente', 'validacao', 400);
    exigirCampos(para, ['agente', 'modelo']);
    await exigirSelecionado(c, para.agente);
    if (para.modelo !== undefined && !(typeof para.modelo === 'string' && RE_MODELO.test(para.modelo))) throw new ErroRota('modelo inválido', 'validacao', 400);
    return { agente: para.agente, modelo: para.modelo ?? await c.modeloDe(para.agente) };
  }

  async function tarefaDaRota(c, id) {
    exigirInicializado(c);
    return c.tarefas.ler(id);
  }

  async function concluir(c, id) {
    const tarefa = await tarefaDaRota(c, id);
    if (tarefa.status !== 'em_validacao') throw new ErroRota(`concluir exige a tarefa em em_validacao (está em ${tarefa.status})`, 'transicao_invalida', 409);
    const cwd = c.executor.worktreeDe(id);
    if (!existsSync(cwd)) throw new ErroRota('o worktree da tarefa não existe', 'sem_worktree', 409);
    const cfg = await c.lerConfig();
    const motor = execucao.motorPrincipal ?? criarMotorCli({ cwd: c.raiz });
    const conclusao = criarConclusao({
      gate: criarGateConclusao({ testes: c.testes, lerHead }),
      avaliador: criarAvaliadorCriterios({ motor, ehPrincipal: c.ehPrincipal, agora }),
      tarefas: c.tarefas, agora,
      // Passo pós-conclusão (T074): o mesmo `integracao` injetável da rota de repetir; nunca merge.
      aposConcluir: ({ id: tid }) => criarIntegracao({ ...integracao, store: c.store, tarefas: c.tarefas, plano: c.plano, auditoria: c.auditoria, repo: c.raiz })
        .integrar(tid, { origem: 'automatico' }),
    });
    const commit = await lerHead(cwd);
    return conclusao.concluir({ id, comandos: tarefa.testes ?? [], cwd, commit, validador: cfg?.papeis?.principal });
  }

  async function tratar({ req, res, rota, metodo, enviarJson }) {
    let m;
    try {
      if (metodo === 'GET' && rota === '/api/execucao') {
        const c = contexto();
        enviarJson(res, 200, { agentes: await estadoDosAgentes(c), trocas: await ultimasTrocas(c), perfilAmplo: await estadoPerfil(c), emExecucao: c.executor.emExecucao() });
        return true;
      }
      if (metodo === 'GET' && rota === '/api/execucao/agentes') {
        enviarJson(res, 200, { agentes: await agentesEscolhidos(contexto()) });
        return true;
      }
      if (metodo === 'GET' && rota === '/api/execucao/perfil-amplo') {
        enviarJson(res, 200, await estadoPerfil(contexto()));
        return true;
      }
      if (metodo !== 'POST') return false;

      if (rota === '/api/execucao/agentes') {
        const { corpo } = await lerCorpo(req);
        exigirCampos(corpo, ['agentes']);
        const ids = corpo.agentes;
        if (!Array.isArray(ids) || ids.length === 0 || ids.some((a) => !AGENTES.includes(a)) || new Set(ids).size !== ids.length) {
          throw new ErroRota(`agentes: lista não vazia, sem repetição, só de ${AGENTES.join(', ')}`, 'agente_invalido', 400);
        }
        const c = contexto();
        exigirInicializado(c);
        const atual = await c.lerConfig();
        if (!atual) throw new ErroRota('config.json ilegível: corrija antes de editar', 'contrato', 422);
        await c.store.escrever('config.json', { ...atual, agentes: ids, fallback: ids });
        enviarJson(res, 200, { agentes: await agentesEscolhidos(c) });
        return true;
      }
      if (rota === '/api/execucao/perfil-amplo') {
        const { corpo } = await lerCorpo(req);
        enviarJson(res, 200, await perfilAmplo(contexto(), corpo));
        return true;
      }
      if (rota === '/api/execucao/testes/confirmar') {
        const { corpo } = await lerCorpo(req);
        exigirCampos(corpo, ['comando', 'confirmar']);
        const c = contexto();
        exigirInicializado(c);
        enviarJson(res, 200, await c.testes.confirmar(corpo.comando, { confirmar: corpo.confirmar }));
        return true;
      }
      if (!(m = /^\/api\/tarefas\/(T-[0-9]{3,5})\/(delegar|iniciar|parar|redirecionar|concluir)$/.exec(rota))) return false;
      const [, id, acao] = m;
      const { corpo } = await lerCorpo(req);
      const c = contexto();

      if (acao === 'delegar') {
        exigirCampos(corpo, ['agente', 'modelo']);
        const t = await tarefaDaRota(c, id);
        if (!['pendente', 'reprovada'].includes(t.status)) throw new ErroRota(`delegar exige tarefa pendente ou reprovada (está em ${t.status}); em andamento use redirecionar`, 'transicao_invalida', 409);
        const para = await paraPar(c, corpo);
        enviarJson(res, 200, await c.tarefas.delegar(id, para));
        return true;
      }
      if (acao === 'iniciar') {
        exigirCampos(corpo, []);
        const t = await tarefaDaRota(c, id);
        if (!['pendente', 'reprovada'].includes(t.status)) throw new ErroRota(`iniciar exige tarefa pendente ou reprovada (está em ${t.status})`, 'transicao_invalida', 409);
        if (!t.responsavel) throw new ErroRota('delegue a tarefa a um agente antes de iniciar', 'sem_responsavel', 409);
        await exigirSelecionado(c, t.responsavel.agente);
        if (!adaptadores[t.responsavel.agente]) throw new ErroRota(`agente '${t.responsavel.agente}' sem adaptador`, 'sem_adaptador', 409);
        if (c.executor.ocupado()) throw new ErroRota(`já há um agente em execução neste projeto (${c.executor.emExecucao()})`, 'agente_ocupado', 409);
        if (!(await c.plano.aprovacaoValida())) throw new ErroRota('a tarefa só começa com aprovação válida do plano', 'sem_aprovacao', 409);
        lancar(c, id, t.responsavel);
        enviarJson(res, 202, { iniciada: true, tarefa: id, responsavel: t.responsavel });
        return true;
      }
      if (acao === 'parar') {
        exigirCampos(corpo, []);
        exigirInicializado(c);
        if (c.executor.emExecucao() !== id || !c.corrida) throw new ErroRota('nenhum agente em execução para esta tarefa', 'nada_em_execucao', 409);
        c.corrida.parada = 'usuario';
        await c.executor.parar();
        enviarJson(res, 200, { parada: true, tarefa: id });
        return true;
      }
      if (acao === 'redirecionar') {
        exigirCampos(corpo, ['para']);
        const t = await tarefaDaRota(c, id);
        if (t.status !== 'em_andamento' || !t.responsavel) throw new ErroRota(`redirecionar exige tarefa em andamento (está em ${t.status})`, 'transicao_invalida', 409);
        const para = await paraPar(c, corpo.para);
        if (para.agente === t.responsavel.agente) throw new ErroRota('o novo agente é o mesmo do responsável atual', 'mesmo_agente', 409);
        const worktree = c.executor.worktreeDe(id);
        if (!existsSync(worktree)) throw new ErroRota('o worktree da tarefa não existe', 'sem_worktree', 409);
        enviarJson(res, 200, await c.maquina.redirecionar({ tarefaId: id, worktree, branch: `harness/${id}`, de: t.responsavel, para }));
        return true;
      }
      exigirCampos(corpo, []);
      enviarJson(res, 200, await concluir(c, id));
      return true;
    } catch (e) {
      const { status, corpo } = traduzirErro(e);
      enviarJson(res, status, corpo);
      return true;
    }
  }

  tratar.eventos = eventos;
  /** Liga o observador do projeto ativo no bootstrap (sem projeto ativo, não faz nada). */
  tratar.prepararAtivo = () => { try { contexto(); } catch { /* sem projeto ativo */ } };
  tratar.parar = () => { for (const c of projetos.values()) c.observador?.parar(); };
  return tratar;
}
