/* @puro:inicio */
// Parte pura das telas do Harness (T082 a T085): sem DOM, rede nem relógio, testada por node:test
// em test/app.test.js. O texto que vem do servidor nunca vira HTML: quem desenha usa só textContent.
const HarnessTelas = (() => {
  const TELAS = Object.freeze(['projeto', 'sessao', 'tarefas', 'memoria']);

  const hashDaTela = (tela) => `#/${tela}`;
  function telaDoHash(hash) {
    const nome = String(hash ?? '').replace(/^#\/?/, '');
    return TELAS.includes(nome) ? nome : 'projeto';
  }

  /** Estado de qualquer tela: carregando vence, depois erro, depois vazio. */
  function estadoDaTela({ carregando = false, erro = null, itens = null } = {}) {
    if (carregando) return { fase: 'carregando', mensagem: 'Carregando…' };
    if (erro) return { fase: 'erro', mensagem: String(erro) };
    if (!Array.isArray(itens) || itens.length === 0) return { fase: 'vazio', mensagem: '' };
    return { fase: 'pronto', mensagem: '' };
  }

  // ---- T082 · Projeto (H6.a) ----
  const NOME_PROJETO = /^[A-Za-z0-9_.-]{1,100}$/;
  const RESERVADO_WINDOWS = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

  function modeloProjetos(resp, busca = '') {
    const ativoId = resp?.ativoId ?? null;
    const q = String(busca ?? '').trim().toLowerCase();
    const todos = Array.isArray(resp?.projetos) ? resp.projetos : [];
    const itens = todos
      .filter((p) => !q || String(p.id).toLowerCase().includes(q))
      .map((p) => ({
        id: String(p.id),
        origem: p.origem === 'github' ? 'github' : 'local',
        caminho: p.caminho ?? null,
        ativo: p.id === ativoId,
        harness: p.temHarness ? 'com .harness/' : 'sem .harness/',
      }));
    const avisos = (Array.isArray(resp?.erros) ? resp.erros : []).map((e) => `${e.fonte}: ${e.mensagem}`);
    return { ...estadoDaTela({ itens }), itens, avisos, ativoId };
  }

  function corpoAtivarGithub(id) {
    const [owner, repo, ...resto] = String(id ?? '').split('/');
    return owner && repo && resto.length === 0 ? { owner, repo } : null;
  }
  const ehCaminhoAbsoluto = (c) => /^([A-Za-z]:[\\/]|\\\\|\/)/.test(c);
  function corpoAtivarLocal(caminho) {
    const c = String(caminho ?? '').trim();
    return c && ehCaminhoAbsoluto(c) ? { caminho: c } : null;
  }
  function corpoProjetoNovo(nome, criarNoGithub) {
    const n = String(nome ?? '');
    if (!NOME_PROJETO.test(n) || /^\.+$/.test(n) || n.startsWith('-') || RESERVADO_WINDOWS.test(n)) return null;
    return criarNoGithub ? { nome: n, github: { criar: true } } : { nome: n };
  }

  // ---- T083 · Sessão principal (H6.b) ----
  const PAPEIS_CHAT = ['usuario', 'assistente'];
  const ETAPAS_PULAVEIS = ['contexto', 'grill'];

  function modeloSessao(resp) {
    const itens = (Array.isArray(resp?.chat) ? resp.chat : []).map((l) => ({
      papel: PAPEIS_CHAT.includes(l?.papel) ? l.papel : 'sistema',
      texto: String(l?.texto ?? ''),
      em: l?.em ?? null,
    }));
    const contexto = (Array.isArray(resp?.contexto) ? resp.contexto : [])
      .map((c) => `${c.tipo === 'arquivo' ? `arquivo ${c.caminho ?? ''}`.trim() : 'texto colado'} (${c.tamanho ?? 0})`);
    return {
      chat: { ...estadoDaTela({ itens }), itens },
      contexto,
      grill: { pendente: resp?.grill?.pendente ?? null, respondidas: resp?.grill?.respondidas ?? 0 },
    };
  }

  function indicadorPrincipal(config) {
    const p = config?.papeis?.principal;
    return p?.agente && p?.modelo ? `Principal: ${p.agente} · ${p.modelo}` : 'Principal: não definido';
  }

  /** Única porta das ações da tela: cada nome vai a uma rota fixa; o que não está na tabela não sai. */
  const ACOES_SESSAO = Object.freeze(['enviar', 'contexto-texto', 'contexto-limpar', 'grill-proxima', 'grill-responder', 'grill-pular', 'gerar', 'revisar', 'quebrar', 'pular', 'aprovar']);
  function requisicaoSessao(acao, args = {}) {
    if (!ACOES_SESSAO.includes(acao)) return null;
    const texto = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    switch (acao) {
      case 'enviar': { const m = texto(args.mensagem); return m ? { rota: '/api/sessao/enviar', corpo: { mensagem: m } } : null; }
      case 'contexto-texto': { const t = texto(args.texto); return t ? { rota: '/api/sessao/contexto', corpo: { texto: t } } : null; }
      case 'contexto-limpar': return { rota: '/api/sessao/contexto/limpar', corpo: {} };
      case 'grill-proxima': return { rota: '/api/sessao/grill/proxima', corpo: {} };
      case 'grill-responder': { const t = texto(args.texto); return t ? { rota: '/api/sessao/grill/responder', corpo: { texto: t } } : null; }
      case 'grill-pular': return { rota: '/api/sessao/grill/pular-pergunta', corpo: {} };
      case 'gerar': return { rota: '/api/sessao/gerar', corpo: {} };
      case 'revisar': return { rota: '/api/sessao/revisar', corpo: {} };
      case 'quebrar': return { rota: '/api/sessao/quebrar', corpo: {} };
      case 'pular': return ETAPAS_PULAVEIS.includes(args.etapa) ? { rota: '/api/sessao/pular', corpo: { etapa: args.etapa } } : null;
      // A aprovação só sai com `confirmado === true` (booleano literal, vindo do clique explícito).
      case 'aprovar': return args.confirmado === true ? { rota: '/api/sessao/aprovar', corpo: { confirmar: true } } : null;
      default: return null;
    }
  }

  function resumoQuebra(r) {
    const criadas = Array.isArray(r?.criadas) ? r.criadas : [];
    const recusadas = Array.isArray(r?.recusadas) ? r.recusadas : [];
    if (!criadas.length) return recusadas.length ? `Nenhuma tarefa criada; ${recusadas.length} recusada${recusadas.length === 1 ? '' : 's'}` : 'Nenhuma tarefa criada';
    const base = `${criadas.length} tarefa${criadas.length === 1 ? '' : 's'} criada${criadas.length === 1 ? '' : 's'} (${criadas.join(', ')})`;
    return recusadas.length ? `${base}; ${recusadas.length} recusada${recusadas.length === 1 ? '' : 's'}` : base;
  }

  function resumoRevisao(r) {
    if (!r?.resultado) return 'Revisão sem resultado';
    const n = Array.isArray(r.itens) ? r.itens.length : 0;
    return `Revisão: ${r.resultado} (${n} ${n === 1 ? 'item' : 'itens'})`;
  }

  function textoAprovacao(ap) {
    const puladas = (Array.isArray(ap?.etapasPuladas) ? ap.etapasPuladas : []).map((e) => e.etapa);
    const sufixo = puladas.length ? ` (puladas: ${puladas.join(', ')})` : '';
    if (ap?.estado === 'valida') return `Plano aprovado${sufixo}`;
    if (ap?.estado === 'invalida') return 'Aprovação inválida: spec ou plano mudou depois de aprovar';
    return `Plano ainda não aprovado${sufixo}`;
  }

  // ---- T084 · Tarefas e agentes (H6.c, RF-128) ----
  const ORDEM_ESTADOS = ['em_andamento', 'em_validacao', 'pendente', 'reprovada', 'bloqueada', 'concluida', 'cancelada'];
  const ROTULO_ESTADO = {
    em_andamento: 'Em andamento', em_validacao: 'Em validação', pendente: 'Pendente', reprovada: 'Reprovada',
    bloqueada: 'Bloqueada', concluida: 'Concluída', cancelada: 'Cancelada',
  };
  const RE_TAREFA = /^T-[0-9]{3,5}$/;
  const par = (p) => (p?.agente ? `${p.agente}${p.modelo ? ` · ${p.modelo}` : ''}` : null);

  function ultimoEventoDe(t) {
    const h = Array.isArray(t?.historico) ? t.historico[t.historico.length - 1] : null;
    if (!h) return 'sem eventos';
    return `${h.de ?? 'nova'} → ${h.para} · ${h.por ?? '?'}${h.motivo ? ` · ${h.motivo}` : ''}`;
  }

  function criteriosDe(t) {
    const total = Array.isArray(t?.criterios) ? t.criterios.length : 0;
    const ok = (t?.validacao?.criterios ?? []).filter((c) => c.atendido === true).length;
    return `${ok}/${total} critérios atendidos`;
  }

  function modeloTarefas(tarefas) {
    const lista = Array.isArray(tarefas) ? tarefas : [];
    const grupos = ORDEM_ESTADOS
      .map((estadoT) => ({
        estado: estadoT,
        rotulo: ROTULO_ESTADO[estadoT],
        itens: lista.filter((t) => t.status === estadoT).map((t) => ({
          id: t.id, titulo: String(t.titulo ?? ''), status: t.status,
          responsavel: par(t.responsavel) ?? 'sem responsável',
          criterios: criteriosDe(t), ultimoEvento: ultimoEventoDe(t),
        })),
      }))
      .filter((g) => g.itens.length);
    return { ...estadoDaTela({ itens: lista }), grupos };
  }

  const LIMITE_AVISOS = 20;
  const estadoInicialAoVivo = (tarefas) => ({
    tarefas: Array.isArray(tarefas) ? tarefas : [], avisos: [], ultimoPorTarefa: {}, situacaoPorTarefa: {}, trocaPorTarefa: {}, ultimoId: 0, recarregar: false,
  });

  function textoTroca(d) {
    const de = par(d.anterior) ?? '?';
    const motivo = d.motivo ? ` (${d.motivo})` : '';
    return d.proximo ? `${d.tarefa}: troca de ${de} para ${par(d.proximo)}${motivo}` : `${d.tarefa}: parada de ${de}${motivo}`;
  }

  /** Reducer dos eventos de /ws/eventos: puro, não muda o estado recebido e ignora id já visto. */
  function aplicarEvento(estadoAtual, ev) {
    if (!ev || typeof ev !== 'object' || !['tarefa', 'agente', 'troca'].includes(ev.tipo)) return estadoAtual;
    if (!Number.isFinite(ev.id) || ev.id <= estadoAtual.ultimoId) return estadoAtual;
    const d = ev.dados ?? {};
    const prox = { ...estadoAtual, ultimoId: ev.id, recarregar: false };
    const existe = estadoAtual.tarefas.some((t) => t.id === d.tarefa);
    if (!existe) prox.recarregar = true;
    if (ev.tipo === 'tarefa' && existe) {
      prox.tarefas = estadoAtual.tarefas.map((t) => (t.id === d.tarefa ? { ...t, status: d.status ?? t.status } : t));
      prox.ultimoPorTarefa = { ...estadoAtual.ultimoPorTarefa, [d.tarefa]: `${d.status ?? '?'}${d.agente ? ` · ${d.agente}` : ''} · ${ev.em}` };
    } else if (ev.tipo === 'agente' && d.tarefa) {
      prox.situacaoPorTarefa = { ...estadoAtual.situacaoPorTarefa, [d.tarefa]: d.situacao ?? '?' };
      prox.ultimoPorTarefa = { ...estadoAtual.ultimoPorTarefa, [d.tarefa]: `${d.situacao ?? '?'} · ${ev.em}` };
    } else if (ev.tipo === 'troca' && d.tarefa) {
      if (existe && d.proximo) {
        prox.tarefas = estadoAtual.tarefas.map((t) => (t.id === d.tarefa ? { ...t, responsavel: { agente: d.proximo.agente, modelo: d.proximo.modelo } } : t));
      }
      prox.avisos = [{ id: ev.id, em: ev.em, texto: textoTroca(d) }, ...estadoAtual.avisos].slice(0, LIMITE_AVISOS);
      prox.trocaPorTarefa = { ...estadoAtual.trocaPorTarefa, [d.tarefa]: d };
    }
    return prox;
  }

  /** Handoff da tarefa ativa: a última passagem registrada nos eventos de troca daquela tarefa. */
  function passagemDaTarefa(estadoAoVivo, id) {
    const d = estadoAoVivo.trocaPorTarefa[id];
    if (!d) return null;
    return `${par(d.anterior) ?? '?'} → ${par(d.proximo) ?? 'parada'}${d.motivo ? ` · ${d.motivo}` : ''}${d.resultado ? ` · ${d.resultado}` : ''}`;
  }

  const ACOES_POR_ESTADO = { pendente: ['delegar', 'iniciar'], reprovada: ['delegar', 'iniciar'], em_andamento: ['parar', 'redirecionar'], em_validacao: ['concluir'], concluida: ['integrar'] };
  const acoesDaTarefa = (t) => [...(ACOES_POR_ESTADO[t?.status] ?? [])];

  function requisicaoTarefa(acao, id, args = {}) {
    if (!RE_TAREFA.test(String(id))) return null;
    if (!['delegar', 'iniciar', 'parar', 'redirecionar', 'concluir', 'integrar'].includes(acao)) return null;
    const rota = `/api/tarefas/${id}/${acao}`;
    if (acao === 'delegar') return args.agente && args.modelo ? { rota, corpo: { agente: args.agente, modelo: args.modelo } } : null;
    if (acao === 'redirecionar') return args.agente && args.modelo ? { rota, corpo: { para: { agente: args.agente, modelo: args.modelo } } } : null;
    return { rota, corpo: {} };
  }

  function situacaoDoAgente(a) {
    if (a?.estado === 'conectado') return 'conectado';
    if (a?.estado === 'cota_esgotada') return a.ate ? `cota esgotada até ${a.ate}` : 'cota esgotada, sem previsão de volta';
    if (a?.estado === 'indisponivel') return `indisponível (${a.motivo ?? 'sem motivo'})`;
    return 'estado desconhecido';
  }

  /** Últimas trocas da auditoria, da mais nova para a mais antiga (o servidor manda as 20 últimas em ordem). */
  function modeloTrocas(lista) {
    const base = Array.isArray(lista) ? lista : [];
    const itens = base.map((t) => `${t.tarefa}: ${par(t.de) ?? '?'} para ${par(t.para) ?? 'ninguém'} · ${t.motivo ?? '-'} · ${t.resultado ?? '-'}`).reverse();
    return { ...estadoDaTela({ itens }), itens };
  }

  function modeloHandoff(resp) {
    if (!resp || resp.existe !== true || typeof resp.texto !== 'string') return { ...estadoDaTela({ itens: [] }), texto: '', avisos: [] };
    const avisos = [...(resp.truncado ? ['texto cortado no limite de leitura'] : []), ...(resp.redigido ? ['segredo redigido pelo servidor'] : [])];
    return { ...estadoDaTela({ itens: [1] }), texto: resp.texto, avisos };
  }

  function rotaDoFato(slug) {
    return typeof slug === 'string' && /^[a-z0-9-]{3,60}$/.test(slug) ? `/api/harness/memoria/${slug}` : null;
  }

  function modeloAgentes(resp) {
    const lista = Array.isArray(resp?.agentes) ? resp.agentes : [];
    const itens = lista.map((a) => ({ agente: a.agente, modelo: a.modelo ?? null, ordem: a.ordem, rotulo: `${a.ordem}. ${par(a) ?? a.agente}`, situacao: situacaoDoAgente(a) }));
    return { ...estadoDaTela({ itens }), itens, emExecucao: resp?.emExecucao ?? null, perfilAmplo: resp?.perfilAmplo?.habilitado === true };
  }

  function corpoOrdemAgentes(agentes, indice, delta) {
    const lista = (Array.isArray(agentes) ? agentes : []).map((a) => a.agente);
    const alvo = indice + delta;
    if (!Number.isInteger(indice) || indice < 0 || indice >= lista.length || alvo < 0 || alvo >= lista.length || Math.abs(delta) !== 1) return null;
    [lista[indice], lista[alvo]] = [lista[alvo], lista[indice]];
    return { agentes: lista };
  }

  function corpoPerfilAmplo(acao, confirmou) {
    if (acao === 'habilitar') return confirmou === true ? { acao, confirmar: true } : null;
    return acao === 'desabilitar' ? { acao } : null;
  }

  function urlEventos(loc, token) {
    return `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/ws/eventos?token=${encodeURIComponent(token)}`;
  }

  // ---- T085 · Memória e plano (H6.d, RF-108) ----
  const RE_LINHA_FATO = /^- \[([^\]]+)\]\(([a-z0-9-]+)\.md\) · ([^·]*) · ([^·]*) · ?(.*)$/;

  function modeloMemoria(texto) {
    const ativos = [];
    const arquivados = [];
    let alvo = ativos;
    for (const l of String(texto ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      if (l.trim() === '## Arquivados') alvo = arquivados;
      else if (l.trim() === '## Ativos') alvo = ativos;
      else {
        const m = RE_LINHA_FATO.exec(l);
        if (m) alvo.push({ titulo: m[1], slug: m[2], tipo: m[3].trim(), data: m[4].trim(), resumo: m[5].trim() });
      }
    }
    return { ...estadoDaTela({ itens: [...ativos, ...arquivados] }), ativos, arquivados };
  }

  function modeloDesvios(desvios) {
    const itens = (Array.isArray(desvios) ? desvios : []).map((d) => ({
      arquivo: String(d.arquivo ?? ''), campo: String(d.campo ?? ''), regra: String(d.regra ?? ''),
      texto: `${d.arquivo} · ${d.campo ? `campo ${d.campo}` : 'arquivo inteiro'} · regra ${d.regra}`,
    }));
    return { ...estadoDaTela({ itens }), itens };
  }

  function modeloPlano(resp) {
    const rev = resp?.revisao;
    const linhas = (Array.isArray(rev?.itens) ? rev.itens : [])
      .map((i) => [i.ok ? 'ok' : 'reprovado', i.criterio ?? i.id, i.motivo].filter(Boolean).join(' · '));
    return {
      spec: typeof resp?.spec === 'string' ? resp.spec : null,
      plano: typeof resp?.plano === 'string' ? resp.plano : null,
      revisao: { resumo: rev ? resumoRevisao(rev) : 'Sem revisão registrada', linhas },
      aprovacao: textoAprovacao(resp?.aprovacao),
      puladas: (Array.isArray(resp?.aprovacao?.etapasPuladas) ? resp.aprovacao.etapasPuladas : []).map((e) => `${e.etapa}${e.data ? ` (${e.data})` : ''}`),
    };
  }

  function modeloHarness(resp) {
    if (!resp || resp.inicializado !== true) return { fase: 'vazio', mensagem: '' };
    return { fase: 'pronto', mensagem: '' };
  }

  return Object.freeze({
    TELAS, hashDaTela, telaDoHash, estadoDaTela,
    modeloProjetos, corpoAtivarGithub, corpoAtivarLocal, corpoProjetoNovo,
    modeloSessao, indicadorPrincipal, ACOES_SESSAO, requisicaoSessao, resumoQuebra, resumoRevisao, textoAprovacao,
    modeloTarefas, estadoInicialAoVivo, aplicarEvento, passagemDaTarefa, acoesDaTarefa, requisicaoTarefa,
    modeloAgentes, modeloTrocas, modeloHandoff, rotaDoFato, corpoOrdemAgentes, corpoPerfilAmplo, urlEventos,
    modeloMemoria, modeloDesvios, modeloPlano, modeloHarness,
  });
})();
/* @puro:fim */

(() => {
  const { Terminal } = window;
  const { FitAddon } = window.FitAddon;

  const estado = {
    token: '',
    telaAtual: null,
    perfis: [],
    harness: { raiz: '', projetos: [], tarefas: [] },
    github: { conectado: false, metodo: null, usuario: null },
    workspaces: { ativoId: null, ativo: null, repositorios: [] },
    ghReposCache: [],
    ghSelecionados: new Set(),
    deviceFlow: null,
    abas: new Map(), // id -> { info, pane, term, fit, ws, naoLido }
    ativaId: null,
  };

  const el = {
    btnInicio: document.getElementById('btn-inicio'),
    tabStrip: document.getElementById('tab-strip'),
    btnNovaAba: document.getElementById('btn-nova-aba'),
    selectWorkspaceAtivo: document.getElementById('select-workspace-ativo'),
    btnGithubModal: document.getElementById('btn-github-modal'),
    ghDot: document.getElementById('gh-dot'),
    ghLabel: document.getElementById('gh-label'),
    linkPainelIa: document.getElementById('link-painel-ia'),
    tabToolbar: document.getElementById('tab-toolbar'),
    metaAgente: document.getElementById('meta-agente'),
    metaStatus: document.getElementById('meta-status'),
    metaProjeto: document.getElementById('meta-projeto'),
    metaCwd: document.getElementById('meta-cwd'),
    btnEnviarPrompt: document.getElementById('btn-enviar-prompt'),
    btnLimparTerm: document.getElementById('btn-limpar-term'),
    btnFecharAtiva: document.getElementById('btn-fechar-ativa'),
    emptyState: document.getElementById('empty-state'),
    workspacesGrid: document.getElementById('workspaces-grid'),
    btnAbrirGhHome: document.getElementById('btn-abrir-gh-home'),
    quickCards: document.getElementById('quick-cards'),
    terminalsContainer: document.getElementById('terminals-container'),
    statusConexao: document.getElementById('status-conexao'),
    statusAbas: document.getElementById('status-abas'),
    statusRaiz: document.getElementById('status-raiz'),
    formHome: document.getElementById('form-home'),
    homePerfil: document.getElementById('home-perfil'),
    homeProjeto: document.getElementById('home-projeto'),
    homeTarefa: document.getElementById('home-tarefa'),
    homeTitulo: document.getElementById('home-titulo'),
    homeComPrompt: document.getElementById('home-com-prompt'),
    modal: document.getElementById('modal-nova-aba'),
    formModal: document.getElementById('form-modal'),
    modalPerfisRapidos: document.getElementById('modal-perfis-rapidos'),
    modalWorkspace: document.getElementById('modal-workspace'),
    modalPerfil: document.getElementById('modal-perfil'),
    modalProjeto: document.getElementById('modal-projeto'),
    modalTarefa: document.getElementById('modal-tarefa'),
    modalTitulo: document.getElementById('modal-titulo'),
    modalComPrompt: document.getElementById('modal-com-prompt'),
    btnFecharModal: document.getElementById('btn-fechar-modal'),
    btnCancelarModal: document.getElementById('btn-cancelar-modal'),
    modalGithub: document.getElementById('modal-github'),
    btnFecharGh: document.getElementById('btn-fechar-gh'),
    ghConnectedBar: document.getElementById('gh-connected-bar'),
    ghAvatar: document.getElementById('gh-avatar'),
    ghUserLogin: document.getElementById('gh-user-login'),
    ghUserMetodo: document.getElementById('gh-user-metodo'),
    btnRecarregarRepos: document.getElementById('btn-recarregar-repos'),
    btnDesconectarGh: document.getElementById('btn-desconectar-gh'),
    ghAuthPanel: document.getElementById('gh-auth-panel'),
    btnConectarGhCli: document.getElementById('btn-conectar-gh-cli'),
    btnLoginGhWeb: document.getElementById('btn-login-gh-web'),
    inputGhToken: document.getElementById('input-gh-token'),
    btnSalvarGhToken: document.getElementById('btn-salvar-gh-token'),
    inputGhClientId: document.getElementById('input-gh-client-id'),
    btnIniciarDevice: document.getElementById('btn-iniciar-device'),
    deviceFlowBox: document.getElementById('device-flow-box'),
    deviceUserCode: document.getElementById('device-user-code'),
    deviceLink: document.getElementById('device-link'),
    btnConfirmarDevice: document.getElementById('btn-confirmar-device'),
    ghReposPanel: document.getElementById('gh-repos-panel'),
    inputBuscaRepos: document.getElementById('input-busca-repos'),
    btnMarcarVisiveis: document.getElementById('btn-marcar-visiveis'),
    btnLimparSelecao: document.getElementById('btn-limpar-selecao'),
    ghReposList: document.getElementById('gh-repos-list'),
    checkInitSdd: document.getElementById('check-init-sdd'),
    labelContagemRepos: document.getElementById('label-contagem-repos'),
    btnIncluirSelecionados: document.getElementById('btn-incluir-selecionados'),
    inputPastaLocal: document.getElementById('input-pasta-local'),
    checkInitLocal: document.getElementById('check-init-local'),
    btnIncluirLocal: document.getElementById('btn-incluir-local'),
    toast: document.getElementById('toast'),
  };

  let timerToast = null;
  function avisar(texto) {
    el.toast.textContent = texto;
    el.toast.classList.remove('hidden');
    clearTimeout(timerToast);
    timerToast = setTimeout(() => el.toast.classList.add('hidden'), 3800);
  }

  async function api(caminho, opts = {}, tentouRenovar = false) {
    const headers = { ...(opts.headers || {}) };
    if (estado.token) headers['X-Harness-Token'] = estado.token;
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(caminho, { ...opts, headers });
    if (res.status === 401 && !tentouRenovar && caminho !== '/api/bootstrap') {
      const boot = await fetch('/api/bootstrap').then((r) => r.json()).catch(() => null);
      if (boot?.token) {
        estado.token = boot.token;
        return api(caminho, opts, true);
      }
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.erro || `HTTP ${res.status}`);
    return json;
  }

  function preencherSelect(select, opcoes, opcaoVazia = null, valorSelecionado = null) {
    select.textContent = '';
    if (opcaoVazia !== null) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = opcaoVazia;
      select.appendChild(opt);
    }
    for (const item of opcoes) {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if (item.disabled) opt.disabled = true;
      if (valorSelecionado !== null && item.value === valorSelecionado) opt.selected = true;
      select.appendChild(opt);
    }
  }

  function atualizarTopoGitHubEWorkspaces() {
    const conectado = Boolean(estado.github?.conectado && estado.github?.usuario?.login);
    el.ghDot.classList.toggle('online', conectado);
    el.ghLabel.textContent = conectado ? `@${estado.github.usuario.login}` : 'Conectar GitHub';

    const repos = estado.workspaces?.repositorios || [];
    if (repos.length === 0) {
      preencherSelect(el.selectWorkspaceAtivo, [{ value: '', label: '(Nenhum repo incluído)' }]);
      preencherSelect(el.modalWorkspace, [{ value: '', label: `(Padrão: ${estado.harness.raiz || '.'})` }]);
    } else {
      const opcoes = repos.map((r) => ({ value: r.id, label: r.nomeCompleto }));
      preencherSelect(el.selectWorkspaceAtivo, opcoes, null, estado.workspaces.ativoId);
      preencherSelect(el.modalWorkspace, opcoes, null, estado.workspaces.ativoId);
    }

    el.statusRaiz.textContent = estado.workspaces?.ativo?.caminhoLocal || estado.harness.raiz || '';
  }

  function renderizarWorkspacesHome() {
    el.workspacesGrid.textContent = '';
    const repos = estado.workspaces?.repositorios || [];

    if (repos.length === 0) {
      const banner = document.createElement('div');
      banner.className = 'ws-empty-banner';

      const texto = document.createElement('div');
      const h = document.createElement('strong');
      h.textContent = 'Nenhum projeto incluído no Harness ainda';
      const p = document.createElement('p');
      p.textContent = 'Conecte sua conta do GitHub para escolher um ou mais repositórios. Nas próximas inicializações eles já ficarão prontos aqui.';
      texto.append(h, p);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-primary';
      btn.textContent = 'Conectar GitHub e escolher projetos';
      btn.addEventListener('click', () => abrirModalGithub());

      banner.append(texto, btn);
      el.workspacesGrid.appendChild(banner);
      return;
    }

    for (const r of repos) {
      const ehAtivo = r.id === estado.workspaces.ativoId;
      const card = document.createElement('div');
      card.className = `ws-card${ehAtivo ? ' active' : ''}`;

      const top = document.createElement('div');
      top.className = 'ws-card-top';

      const nome = document.createElement('div');
      nome.className = 'ws-name';
      nome.textContent = r.nomeCompleto;

      const pill = document.createElement('span');
      pill.className = `pill ${r.temSdd ? 'pill-status running' : 'pill-muted'}`;
      pill.textContent = r.temSdd ? `SDD (${r.projetosSdd} proj)` : 'Sem SDD';

      top.append(nome, pill);

      const pathDiv = document.createElement('div');
      pathDiv.className = 'ws-path';
      pathDiv.textContent = r.caminhoLocal;
      pathDiv.title = r.caminhoLocal;

      const acoes = document.createElement('div');
      acoes.className = 'ws-actions';

      const btnUsar = document.createElement('button');
      btnUsar.type = 'button';
      btnUsar.className = ehAtivo ? 'btn-primary' : 'btn-small';
      btnUsar.textContent = ehAtivo ? 'Repositório ativo' : 'Selecionar';
      btnUsar.disabled = ehAtivo;
      btnUsar.addEventListener('click', () => ativarWorkspace(r.id));
      acoes.appendChild(btnUsar);

      if (!r.temSdd) {
        const btnBoot = document.createElement('button');
        btnBoot.type = 'button';
        btnBoot.className = 'btn-small';
        btnBoot.textContent = 'Inicializar SDD';
        btnBoot.addEventListener('click', () => bootstrapWorkspace(r.id));
        acoes.appendChild(btnBoot);
      }

      const btnRem = document.createElement('button');
      btnRem.type = 'button';
      btnRem.className = 'btn-small btn-danger';
      btnRem.textContent = 'Remover';
      btnRem.title = 'Remove da lista do Harness (não apaga arquivos em disco)';
      btnRem.addEventListener('click', () => removerWorkspace(r.id));
      acoes.appendChild(btnRem);

      card.append(top, pathDiv, acoes);
      el.workspacesGrid.appendChild(card);
    }
  }

  function renderizarCardsEFormularios() {
    atualizarTopoGitHubEWorkspaces();
    renderizarWorkspacesHome();

    el.quickCards.textContent = '';
    el.modalPerfisRapidos.textContent = '';

    for (const p of estado.perfis) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'agent-card';
      card.disabled = !p.disponivel;

      const head = document.createElement('div');
      head.className = 'agent-card-head';

      const badge = document.createElement('span');
      badge.className = 'agent-badge';
      badge.style.background = p.cor;
      badge.textContent = p.icone;

      const st = document.createElement('span');
      st.className = `agent-state${p.disponivel ? '' : ' off'}`;
      st.textContent = p.disponivel ? 'Disponível' : 'Não encontrado no PATH';

      head.append(badge, st);

      const titulo = document.createElement('div');
      titulo.className = 'agent-card-title';
      titulo.textContent = p.nome;

      const desc = document.createElement('div');
      desc.className = 'agent-card-desc';
      desc.textContent = p.descricao;

      card.append(head, titulo, desc);
      card.addEventListener('click', () => abrirNovaAba({ perfilId: p.id }));
      el.quickCards.appendChild(card);

      const rapido = document.createElement('button');
      rapido.type = 'button';
      rapido.className = 'btn-small';
      rapido.disabled = !p.disponivel;
      rapido.textContent = `+ ${p.nome}`;
      rapido.addEventListener('click', () => {
        const wsId = el.modalWorkspace.value;
        el.modal.close();
        abrirNovaAba({ perfilId: p.id, workspaceId: wsId });
      });
      el.modalPerfisRapidos.appendChild(rapido);
    }

    const opcoesPerfis = estado.perfis.map((p) => ({
      value: p.id,
      label: p.disponivel ? p.nome : `${p.nome} (indisponível)`,
      disabled: !p.disponivel,
    }));
    const opcoesProjetos = (estado.harness.projetos || []).map((pr) => ({
      value: pr.chave,
      label: `${pr.chave} · ${pr.fase}`,
    }));
    const opcoesTarefas = (estado.harness.tarefas || ['codigo', 'arquitetura', 'teste', 'pesquisa']).map((t) => ({
      value: t,
      label: t,
    }));

    preencherSelect(el.homePerfil, opcoesPerfis);
    preencherSelect(el.modalPerfil, opcoesPerfis);
    preencherSelect(el.homeProjeto, opcoesProjetos, '(Raiz do repositório ativo)');
    preencherSelect(el.modalProjeto, opcoesProjetos, '(Raiz do repositório escolhido)');
    preencherSelect(el.homeTarefa, opcoesTarefas);
    preencherSelect(el.modalTarefa, opcoesTarefas);
  }

  async function ativarWorkspace(id) {
    if (!id) return;
    try {
      const res = await api('/api/workspaces/ativar', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      estado.workspaces = res.workspaces;
      estado.harness = res.harness;
      renderizarCardsEFormularios();
      avisar(`Repositório ativo: ${id}`);
    } catch (e) {
      avisar(`Erro ao trocar repositório: ${e.message}`);
    }
  }

  async function bootstrapWorkspace(id) {
    try {
      const res = await api('/api/workspaces/bootstrap', {
        method: 'POST',
        body: JSON.stringify({ id }),
      });
      estado.workspaces = res.workspaces;
      estado.harness = res.harness;
      renderizarCardsEFormularios();
      avisar(`Estrutura SDD inicializada em ${id}`);
    } catch (e) {
      avisar(`Erro ao inicializar SDD: ${e.message}`);
    }
  }

  async function removerWorkspace(id) {
    if (!id.includes('/')) return;
    try {
      const res = await api(`/api/workspaces/${id}`, { method: 'DELETE' });
      estado.workspaces = res.workspaces;
      estado.harness = res.harness;
      renderizarCardsEFormularios();
      avisar(`Removido da lista: ${id}`);
    } catch (e) {
      avisar(`Erro ao remover: ${e.message}`);
    }
  }

  // Modal GitHub & Seleção de Múltiplos Repositórios
  function renderizarEstadoModalGitHub() {
    const conectado = Boolean(estado.github?.conectado && estado.github?.usuario?.login);
    el.ghConnectedBar.classList.toggle('hidden', !conectado);
    el.ghAuthPanel.classList.toggle('hidden', conectado);
    el.ghReposPanel.classList.toggle('hidden', !conectado);

    if (conectado) {
      const login = estado.github.usuario.login;
      el.ghAvatar.textContent = login.slice(0, 2).toUpperCase();
      el.ghUserLogin.textContent = `@${login}${estado.github.usuario.nome ? ` (${estado.github.usuario.nome})` : ''}`;
      const mapaMetodo = { gh: 'GitHub CLI (gh)', oauth: 'OAuth Device Flow', token: 'Token local seguro' };
      el.ghUserMetodo.textContent = `Conectado via ${mapaMetodo[estado.github.metodo] || estado.github.metodo}`;
    }
    atualizarContagemSelecionados();
  }

  function atualizarContagemSelecionados() {
    const n = estado.ghSelecionados.size;
    el.labelContagemRepos.textContent = `${n} projeto(s) selecionado(s)`;
    el.btnIncluirSelecionados.disabled = n === 0;
  }

  function renderizarListaReposGitHub() {
    const busca = el.inputBuscaRepos.value.trim().toLowerCase();
    el.ghReposList.textContent = '';
    const visiveis = estado.ghReposCache.filter(
      (r) => !busca || r.nomeCompleto.toLowerCase().includes(busca) || (r.descricao || '').toLowerCase().includes(busca),
    );

    if (visiveis.length === 0) {
      const vazio = document.createElement('div');
      vazio.className = 'gh-repo-item';
      vazio.textContent = 'Nenhum repositório encontrado para este filtro.';
      el.ghReposList.appendChild(vazio);
      return;
    }

    for (const r of visiveis) {
      const row = document.createElement('label');
      row.className = 'gh-repo-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = estado.ghSelecionados.has(r.id);
      cb.addEventListener('change', () => {
        if (cb.checked) estado.ghSelecionados.add(r.id);
        else estado.ghSelecionados.delete(r.id);
        atualizarContagemSelecionados();
      });

      const meta = document.createElement('div');
      meta.className = 'gh-repo-meta';

      const nome = document.createElement('strong');
      nome.textContent = r.nomeCompleto;

      const desc = document.createElement('div');
      desc.className = 'gh-repo-desc';
      desc.textContent = r.descricao || 'Sem descrição';

      meta.append(nome, desc);

      const badgeVis = document.createElement('span');
      badgeVis.className = 'pill pill-muted';
      badgeVis.textContent = r.privado ? 'Privado' : 'Público';

      row.append(cb, meta, badgeVis);

      if (r.jaIncluido) {
        const badgeInc = document.createElement('span');
        badgeInc.className = 'pill pill-status running';
        badgeInc.textContent = 'Já incluído';
        row.appendChild(badgeInc);
      }

      el.ghReposList.appendChild(row);
    }
  }

  async function carregarRepositoriosGitHub() {
    if (!estado.github?.conectado) return;
    el.ghReposList.textContent = 'Carregando seus repositórios do GitHub...';
    try {
      const res = await api('/api/github/repos');
      estado.ghReposCache = res.repositorios || [];
      renderizarListaReposGitHub();
    } catch (e) {
      el.ghReposList.textContent = `Erro ao carregar repositórios: ${e.message}`;
    }
  }

  async function abrirModalGithub() {
    el.modalGithub.showModal();
    if (!estado.github?.conectado) {
      try {
        const res = await api('/api/github/status?auto=1');
        estado.github = res.status;
        atualizarTopoGitHubEWorkspaces();
      } catch { /* segue desconectado */ }
    }
    renderizarEstadoModalGitHub();
    if (estado.github?.conectado) {
      await carregarRepositoriosGitHub();
    }
  }

  function renderizarBarraAbas() {
    el.tabStrip.textContent = '';
    for (const [id, item] of estado.abas.entries()) {
      const tab = document.createElement('div');
      tab.className = `tab${id === estado.ativaId ? ' active' : ''}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(id === estado.ativaId));

      const dot = document.createElement('span');
      dot.className = `tab-dot${item.info.status === 'exited' ? ' exited' : ''}`;
      dot.style.background = item.info.cor;

      const titulo = document.createElement('span');
      titulo.className = 'tab-title';
      titulo.textContent = item.info.titulo;
      titulo.title = `${item.info.titulo} (duplo clique para renomear)`;

      tab.append(dot, titulo);

      if (item.naoLido && id !== estado.ativaId) {
        const unread = document.createElement('span');
        unread.className = 'tab-unread';
        unread.title = 'Nova saída neste terminal';
        tab.appendChild(unread);
      }

      const fechar = document.createElement('button');
      fechar.type = 'button';
      fechar.className = 'tab-close';
      fechar.textContent = '×';
      fechar.title = 'Encerrar e fechar aba';
      fechar.addEventListener('click', (ev) => {
        ev.stopPropagation();
        fecharAba(id);
      });
      tab.appendChild(fechar);

      tab.addEventListener('click', () => ativarAba(id));
      titulo.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        renomearAba(id);
      });

      el.tabStrip.appendChild(tab);
    }

    const total = estado.abas.size;
    const ativas = Array.from(estado.abas.values()).filter((a) => a.info.status === 'running').length;
    el.statusAbas.textContent = `${total} aba${total === 1 ? '' : 's'} (${ativas} em execução)`;
  }

  function atualizarToolbarAtiva() {
    if (estado.telaAtual) return; // uma das telas do Harness está à frente
    const item = estado.ativaId ? estado.abas.get(estado.ativaId) : null;
    el.btnInicio.classList.toggle('active', !item);
    if (!item) {
      el.tabToolbar.classList.add('hidden');
      el.terminalsContainer.classList.add('hidden');
      el.emptyState.classList.remove('hidden');
      return;
    }

    el.emptyState.classList.add('hidden');
    el.terminalsContainer.classList.remove('hidden');
    el.tabToolbar.classList.remove('hidden');

    el.metaAgente.textContent = item.info.nomePerfil;
    el.metaAgente.style.borderColor = item.info.cor;

    el.metaStatus.textContent = item.info.status === 'running'
      ? `Em execução${item.info.pid ? ` · PID ${item.info.pid}` : ''}`
      : `Encerrado (${item.info.exitCode ?? '?'})`;
    el.metaStatus.className = `pill pill-status ${item.info.status}`;

    if (item.info.projeto) {
      el.metaProjeto.textContent = item.info.projeto;
      el.metaProjeto.classList.remove('hidden');
    } else {
      el.metaProjeto.classList.add('hidden');
    }

    el.metaCwd.textContent = item.info.cwd;
    el.btnEnviarPrompt.classList.toggle('hidden', !item.info.promptInicial);
  }

  function ajustarTerminalAtivo() {
    const item = estado.ativaId ? estado.abas.get(estado.ativaId) : null;
    if (!item) return;
    try {
      item.fit.fit();
      if (item.ws && item.ws.readyState === WebSocket.OPEN) {
        item.ws.send(JSON.stringify({ tipo: 'resize', cols: item.term.cols, rows: item.term.rows }));
      }
    } catch { /* container ainda sem dimensões */ }
  }

  function mostrarInicio() {
    sairDasTelas();
    estado.ativaId = null;
    for (const item of estado.abas.values()) {
      item.pane.classList.remove('active');
    }
    renderizarBarraAbas();
    atualizarToolbarAtiva();
  }

  function ativarAba(id) {
    if (!estado.abas.has(id)) return;
    sairDasTelas();
    estado.ativaId = id;
    for (const [abaId, item] of estado.abas.entries()) {
      const ehAtiva = abaId === id;
      item.pane.classList.toggle('active', ehAtiva);
      if (ehAtiva) item.naoLido = false;
    }
    renderizarBarraAbas();
    atualizarToolbarAtiva();
    requestAnimationFrame(() => {
      ajustarTerminalAtivo();
      estado.abas.get(id)?.term.focus();
    });
  }

  function montarAba(info) {
    if (estado.abas.has(info.id)) return estado.abas.get(info.id);

    const pane = document.createElement('div');
    pane.className = 'terminal-pane';
    el.terminalsContainer.appendChild(pane);

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13.5,
      fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
      scrollback: 5000,
      theme: {
        background: '#0b0e14',
        foreground: '#e6edf3',
        cursor: '#58a6ff',
        selectionBackground: 'rgba(88, 166, 255, 0.28)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(pane);

    const item = { info, pane, term, fit, ws: null, naoLido: false };
    estado.abas.set(info.id, item);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/terminais/${encodeURIComponent(info.id)}?token=${encodeURIComponent(estado.token)}`;
    const ws = new WebSocket(wsUrl);
    item.ws = ws;

    term.onData((dados) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ tipo: 'entrada', dados }));
      }
    });

    ws.addEventListener('open', () => {
      if (estado.ativaId === info.id) ajustarTerminalAtivo();
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.tipo === 'init') {
        item.info = msg.terminal;
        if (msg.buffer) term.write(msg.buffer);
        renderizarBarraAbas();
        if (estado.ativaId === info.id) atualizarToolbarAtiva();
      } else if (msg.tipo === 'saida') {
        term.write(msg.dados);
        if (estado.ativaId !== info.id && !item.naoLido) {
          item.naoLido = true;
          renderizarBarraAbas();
        }
      } else if (msg.tipo === 'status') {
        item.info = msg.terminal;
        renderizarBarraAbas();
        if (estado.ativaId === info.id) atualizarToolbarAtiva();
      } else if (msg.tipo === 'removido') {
        desmontarAbaLocal(info.id);
      }
    });

    ws.addEventListener('close', () => {
      if (estado.abas.has(info.id) && item.info.status === 'running') {
        el.statusConexao.textContent = 'WebSocket desconectado — recarregue para reconectar';
      }
    });

    return item;
  }

  function desmontarAbaLocal(id) {
    const item = estado.abas.get(id);
    if (!item) return;
    try { item.ws?.close(); } catch { /* ignore */ }
    item.term.dispose();
    item.pane.remove();
    estado.abas.delete(id);

    if (estado.ativaId === id) {
      const proximas = Array.from(estado.abas.keys());
      estado.ativaId = proximas.length > 0 ? proximas[proximas.length - 1] : null;
      if (estado.ativaId) ativarAba(estado.ativaId);
    }
    renderizarBarraAbas();
    atualizarToolbarAtiva();
  }

  async function abrirNovaAba({ perfilId, workspaceId = '', projeto = '', tarefa = 'codigo', titulo = '', comPrompt = false, comandoInicial = '' }) {
    try {
      let promptInicial = null;
      if (comPrompt) {
        const resPrompt = await api(
          `/api/prompt?agente=${encodeURIComponent(perfilId)}&tarefa=${encodeURIComponent(tarefa)}&projeto=${encodeURIComponent(projeto)}`,
        );
        promptInicial = resPrompt.prompt;
      }

      const wsLista = estado.workspaces?.repositorios || [];
      const wsEscolhido = workspaceId
        ? wsLista.find((w) => w.id === workspaceId)
        : estado.workspaces?.ativo;

      const projObj = projeto ? (estado.harness.projetos || []).find((p) => p.chave === projeto) : null;
      const baseDir = wsEscolhido?.caminhoLocal || undefined;
      const cwd = projObj?.pasta && baseDir ? `${baseDir}/${projObj.pasta}` : (projObj?.pasta || baseDir);
      const sufixoRepo = wsEscolhido ? ` · ${wsEscolhido.repo}` : '';
      const tituloAuto = titulo || (wsEscolhido && !projeto ? `${perfilId}${sufixoRepo}` : undefined);

      const { terminal } = await api('/api/terminais', {
        method: 'POST',
        body: JSON.stringify({
          perfilId,
          projeto: projeto || (wsEscolhido ? wsEscolhido.nomeCompleto : null),
          cwd,
          titulo: tituloAuto,
          promptInicial,
        }),
      });
      const item = montarAba(terminal);
      ativarAba(terminal.id);

      if (comandoInicial) {
        const enviarQuandoAbrir = () => {
          if (item.ws && item.ws.readyState === WebSocket.OPEN) {
            item.ws.send(JSON.stringify({ tipo: 'entrada', dados: `${comandoInicial}\r` }));
          } else {
            item.ws?.addEventListener('open', () => {
              item.ws.send(JSON.stringify({ tipo: 'entrada', dados: `${comandoInicial}\r` }));
            }, { once: true });
          }
        };
        enviarQuandoAbrir();
      }
    } catch (e) {
      avisar(`Erro ao abrir terminal: ${e.message}`);
    }
  }

  async function fecharAba(id) {
    try {
      await api(`/api/terminais/${encodeURIComponent(id)}`, { method: 'DELETE' });
      desmontarAbaLocal(id);
    } catch (e) {
      avisar(`Erro ao fechar aba: ${e.message}`);
    }
  }

  async function renomearAba(id) {
    const item = estado.abas.get(id);
    if (!item) return;
    const novo = window.prompt('Novo título para a aba:', item.info.titulo);
    if (!novo || !novo.trim()) return;
    try {
      const { terminal } = await api(`/api/terminais/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ titulo: novo.trim() }),
      });
      item.info = terminal;
      renderizarBarraAbas();
    } catch (e) {
      avisar(`Erro ao renomear: ${e.message}`);
    }
  }

  // Eventos principais
  el.btnInicio.addEventListener('click', () => mostrarInicio());
  el.btnNovaAba.addEventListener('click', () => el.modal.showModal());
  el.btnFecharModal.addEventListener('click', () => el.modal.close());
  el.btnCancelarModal.addEventListener('click', () => el.modal.close());

  el.selectWorkspaceAtivo.addEventListener('change', () => {
    if (el.selectWorkspaceAtivo.value) ativarWorkspace(el.selectWorkspaceAtivo.value);
  });

  el.btnGithubModal.addEventListener('click', () => abrirModalGithub());
  el.btnAbrirGhHome.addEventListener('click', () => abrirModalGithub());
  el.btnFecharGh.addEventListener('click', () => el.modalGithub.close());

  el.btnConectarGhCli.addEventListener('click', async () => {
    try {
      const res = await api('/api/github/conectar-gh', { method: 'POST', body: '{}' });
      estado.github = res.status;
      atualizarTopoGitHubEWorkspaces();
      renderizarEstadoModalGitHub();
      await carregarRepositoriosGitHub();
      avisar(`Conectado ao GitHub como @${res.status.usuario.login}`);
    } catch (e) {
      avisar(e.message);
    }
  });

  el.btnLoginGhWeb.addEventListener('click', () => {
    el.modalGithub.close();
    abrirNovaAba({
      perfilId: 'shell',
      titulo: 'GitHub Auth Web',
      comandoInicial: 'gh auth login --web -h github.com',
    });
    avisar('Conclua o login no terminal aberto e depois clique em "Conectar com GitHub CLI".');
  });

  el.btnSalvarGhToken.addEventListener('click', async () => {
    const token = el.inputGhToken.value.trim();
    if (!token) return avisar('Informe o token do GitHub');
    try {
      const res = await api('/api/github/token', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      el.inputGhToken.value = '';
      estado.github = res.status;
      atualizarTopoGitHubEWorkspaces();
      renderizarEstadoModalGitHub();
      await carregarRepositoriosGitHub();
      avisar(`Conectado ao GitHub como @${res.status.usuario.login}`);
    } catch (e) {
      avisar(e.message);
    }
  });

  el.btnIniciarDevice.addEventListener('click', async () => {
    try {
      const clientId = el.inputGhClientId.value.trim();
      const dados = await api('/api/github/device/iniciar', {
        method: 'POST',
        body: JSON.stringify({ clientId }),
      });
      estado.deviceFlow = dados;
      el.deviceUserCode.textContent = dados.userCode;
      el.deviceLink.href = dados.verificationUri;
      el.deviceFlowBox.classList.remove('hidden');
    } catch (e) {
      avisar(e.message);
    }
  });

  el.btnConfirmarDevice.addEventListener('click', async () => {
    if (!estado.deviceFlow) return;
    try {
      const res = await api('/api/github/device/confirmar', {
        method: 'POST',
        body: JSON.stringify({
          clientId: estado.deviceFlow.clientId,
          deviceCode: estado.deviceFlow.deviceCode,
        }),
      });
      if (res.pendente) {
        avisar('Autorização ainda pendente no GitHub — conclua no navegador e clique novamente.');
        return;
      }
      el.deviceFlowBox.classList.add('hidden');
      estado.github = res;
      atualizarTopoGitHubEWorkspaces();
      renderizarEstadoModalGitHub();
      await carregarRepositoriosGitHub();
      avisar(`Conectado ao GitHub como @${res.usuario.login}`);
    } catch (e) {
      avisar(e.message);
    }
  });

  el.btnRecarregarRepos.addEventListener('click', () => carregarRepositoriosGitHub());

  el.btnDesconectarGh.addEventListener('click', async () => {
    try {
      const res = await api('/api/github/auth', { method: 'DELETE' });
      estado.github = res.status;
      estado.ghReposCache = [];
      estado.ghSelecionados.clear();
      atualizarTopoGitHubEWorkspaces();
      renderizarEstadoModalGitHub();
      avisar('Conta do GitHub desconectada.');
    } catch (e) {
      avisar(e.message);
    }
  });

  el.inputBuscaRepos.addEventListener('input', () => renderizarListaReposGitHub());

  el.btnMarcarVisiveis.addEventListener('click', () => {
    const busca = el.inputBuscaRepos.value.trim().toLowerCase();
    for (const r of estado.ghReposCache) {
      if (!busca || r.nomeCompleto.toLowerCase().includes(busca) || (r.descricao || '').toLowerCase().includes(busca)) {
        estado.ghSelecionados.add(r.id);
      }
    }
    renderizarListaReposGitHub();
    atualizarContagemSelecionados();
  });

  el.btnLimparSelecao.addEventListener('click', () => {
    estado.ghSelecionados.clear();
    renderizarListaReposGitHub();
    atualizarContagemSelecionados();
  });

  el.btnIncluirSelecionados.addEventListener('click', async () => {
    const escolhidos = estado.ghReposCache.filter((r) => estado.ghSelecionados.has(r.id));
    if (escolhidos.length === 0) return;
    const textoOriginal = el.btnIncluirSelecionados.textContent;
    el.btnIncluirSelecionados.disabled = true;
    el.btnIncluirSelecionados.textContent = 'Clonando e configurando...';
    try {
      const res = await api('/api/workspaces/incluir', {
        method: 'POST',
        body: JSON.stringify({
          repositorios: escolhidos.map((r) => ({
            owner: r.owner,
            repo: r.repo,
            privado: r.privado,
            descricao: r.descricao,
          })),
          inicializarSdd: el.checkInitSdd.checked,
        }),
      });
      estado.workspaces = res.workspaces;
      estado.harness = res.harness;
      estado.ghSelecionados.clear();
      renderizarCardsEFormularios();
      el.modalGithub.close();
      avisar(`${escolhidos.length} projeto(s) incluído(s) no Harness!`);
    } catch (e) {
      avisar(`Erro ao incluir repositórios: ${e.message}`);
    } finally {
      el.btnIncluirSelecionados.textContent = textoOriginal;
      atualizarContagemSelecionados();
    }
  });

  el.btnIncluirLocal.addEventListener('click', async () => {
    const caminho = el.inputPastaLocal.value.trim();
    if (!caminho) return avisar('Informe o caminho da pasta local');
    try {
      const res = await api('/api/workspaces/local', {
        method: 'POST',
        body: JSON.stringify({
          caminho,
          inicializarSdd: el.checkInitLocal.checked,
        }),
      });
      el.inputPastaLocal.value = '';
      estado.workspaces = res.workspaces;
      estado.harness = res.harness;
      renderizarCardsEFormularios();
      el.modalGithub.close();
      avisar('Repositório local incluído no Harness!');
    } catch (e) {
      avisar(`Erro ao vincular pasta: ${e.message}`);
    }
  });

  el.formHome.addEventListener('submit', (ev) => {
    ev.preventDefault();
    abrirNovaAba({
      perfilId: el.homePerfil.value,
      projeto: el.homeProjeto.value,
      tarefa: el.homeTarefa.value,
      titulo: el.homeTitulo.value.trim(),
      comPrompt: el.homeComPrompt.checked,
    });
    el.homeTitulo.value = '';
  });

  el.formModal.addEventListener('submit', (ev) => {
    ev.preventDefault();
    el.modal.close();
    abrirNovaAba({
      perfilId: el.modalPerfil.value,
      workspaceId: el.modalWorkspace.value,
      projeto: el.modalProjeto.value,
      tarefa: el.modalTarefa.value,
      titulo: el.modalTitulo.value.trim(),
      comPrompt: el.modalComPrompt.checked,
    });
    el.modalTitulo.value = '';
  });

  el.btnLimparTerm.addEventListener('click', () => {
    const item = estado.ativaId ? estado.abas.get(estado.ativaId) : null;
    item?.term.clear();
  });

  el.btnFecharAtiva.addEventListener('click', () => {
    if (estado.ativaId) fecharAba(estado.ativaId);
  });

  el.btnEnviarPrompt.addEventListener('click', () => {
    const item = estado.ativaId ? estado.abas.get(estado.ativaId) : null;
    if (!item || !item.info.promptInicial || !item.ws || item.ws.readyState !== WebSocket.OPEN) return;
    item.ws.send(JSON.stringify({ tipo: 'entrada', dados: item.info.promptInicial }));
    item.term.focus();
    avisar('Prompt de passagem inserido no terminal (pressione Enter para enviar).');
  });

  window.addEventListener('resize', () => ajustarTerminalAtivo());
  window.addEventListener('keydown', (ev) => {
    if (ev.altKey && ev.key.toLowerCase() === 't') {
      ev.preventDefault();
      el.modal.showModal();
    }
  });

  // ---- Telas do Harness (T082 a T085, RF-127) ----
  // Navegação por hash, sem recarregar. Todo texto do servidor entra por textContent (nó de texto).
  const T = HarnessTelas;

  function h(tag, props = {}, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const f of filhos.flat()) {
      if (f === null || f === undefined || f === false) continue;
      e.append(f instanceof Node ? f : document.createTextNode(String(f)));
    }
    return e;
  }

  const painelTela = (nome) => document.getElementById(`tela-${nome}`);
  const limpar = (e) => { e.textContent = ''; return e; };

  /** Desenha carregando, erro ou vazio no lugar do conteúdo; devolve true quando a tela está pronta. */
  function desenharEstado(raiz, modelo, textoVazio) {
    if (modelo.fase === 'pronto') return true;
    const classe = { carregando: 'estado-carregando', erro: 'estado-erro', vazio: 'estado-vazio' }[modelo.fase];
    raiz.append(h('p', { class: `estado-tela ${classe}`, role: modelo.fase === 'erro' ? 'alert' : 'status' },
      modelo.fase === 'vazio' ? textoVazio : modelo.mensagem));
    return false;
  }

  const renderizadores = new Map(); // tela -> () => Promise<void>

  function sairDasTelas() {
    if (!estado.telaAtual) return;
    estado.telaAtual = null;
    document.getElementById('telas').classList.add('hidden');
    for (const b of document.querySelectorAll('.nav-tela')) b.classList.toggle('active', b.dataset.tela === 'terminais');
  }

  function mostrarTela(nome) {
    if (nome === 'terminais') {
      sairDasTelas();
      atualizarToolbarAtiva();
      if (window.location.hash) history.replaceState(null, '', window.location.pathname);
      return;
    }
    const tela = T.telaDoHash(T.hashDaTela(nome));
    estado.telaAtual = tela;
    el.tabToolbar.classList.add('hidden');
    el.terminalsContainer.classList.add('hidden');
    el.emptyState.classList.add('hidden');
    document.getElementById('telas').classList.remove('hidden');
    for (const art of document.querySelectorAll('#telas .tela')) art.classList.toggle('hidden', art.dataset.tela !== tela);
    for (const b of document.querySelectorAll('.nav-tela')) b.classList.toggle('active', b.dataset.tela === tela);
    el.btnInicio.classList.remove('active');
    if (window.location.hash !== T.hashDaTela(tela)) history.pushState(null, '', T.hashDaTela(tela));
    renderizadores.get(tela)?.();
  }

  for (const b of document.querySelectorAll('.nav-tela')) b.addEventListener('click', () => mostrarTela(b.dataset.tela));
  window.addEventListener('popstate', () => {
    if (window.location.hash) mostrarTela(T.telaDoHash(window.location.hash));
    else mostrarTela('terminais');
  });

  // ---- T082 · Projeto ----
  const projetoUi = { resp: null, carregando: false, erro: null, busca: '' };

  async function carregarProjetos() {
    projetoUi.carregando = true;
    projetoUi.erro = null;
    desenharProjeto();
    try {
      projetoUi.resp = await api('/api/projetos');
    } catch (e) {
      projetoUi.erro = e.message;
    }
    projetoUi.carregando = false;
    desenharProjeto();
  }

  async function escolherProjeto(item) {
    try {
      if (item.origem === 'github' && !item.caminho) {
        await api('/api/projetos/ativar-github', { method: 'POST', body: JSON.stringify(T.corpoAtivarGithub(item.id)) });
      } else {
        const corpo = T.corpoAtivarLocal(item.caminho);
        if (!corpo) return avisar('Projeto sem caminho local absoluto: use "Escolher pasta local".');
        await api('/api/projetos/ativar-local', { method: 'POST', body: JSON.stringify(corpo) });
      }
      avisar(`Projeto ativo: ${item.id}`);
      await carregarProjetos();
    } catch (e) {
      avisar(e.message);
    }
  }

  function desenharProjeto() {
    const raiz = limpar(painelTela('projeto'));
    raiz.append(h('h2', {}, 'Projeto'));

    const inputBusca = h('input', {
      type: 'search', id: 'projeto-busca', placeholder: 'Buscar projeto por nome', value: projetoUi.busca,
      'aria-label': 'Buscar projeto',
      oninput: (ev) => { projetoUi.busca = ev.target.value; desenharLista(); },
    });
    raiz.append(h('div', { class: 'tela-barra' }, inputBusca, h('button', { class: 'btn-small', type: 'button', onclick: () => carregarProjetos() }, 'Atualizar')));

    const lista = h('div', { class: 'tela-lista', id: 'projeto-lista' });
    raiz.append(lista);
    desenharLista();

    const campoLocal = h('input', { type: 'text', id: 'projeto-caminho', placeholder: 'Caminho absoluto da pasta', 'aria-label': 'Caminho da pasta local' });
    const campoNovo = h('input', { type: 'text', id: 'projeto-nome', placeholder: 'nome-do-projeto', maxlength: 100, 'aria-label': 'Nome do projeto novo' });
    const marcaGh = h('input', { type: 'checkbox', id: 'projeto-criar-gh' });
    raiz.append(
      h('div', { class: 'tela-form' },
        h('h3', {}, 'Escolher pasta local'),
        h('div', { class: 'tela-barra' }, campoLocal, h('button', {
          class: 'btn-small', type: 'button', onclick: async () => {
            const corpo = T.corpoAtivarLocal(campoLocal.value);
            if (!corpo) return avisar('Informe um caminho absoluto.');
            try { await api('/api/projetos/ativar-local', { method: 'POST', body: JSON.stringify(corpo) }); avisar('Pasta ativada.'); await carregarProjetos(); } catch (e) { avisar(e.message); }
          },
        }, 'Escolher')),
      ),
      h('div', { class: 'tela-form' },
        h('h3', {}, 'Projeto novo'),
        h('div', { class: 'tela-barra' }, campoNovo,
          h('label', { class: 'check-row' }, marcaGh, h('span', {}, 'Criar também no GitHub')),
          h('button', {
            class: 'btn-small', type: 'button', onclick: async () => {
              const corpo = T.corpoProjetoNovo(campoNovo.value, marcaGh.checked);
              if (!corpo) return avisar('Nome inválido: use A-Z, a-z, 0-9, "_", "." e "-" (1 a 100), sem começar com "-".');
              try { await api('/api/projetos/novo', { method: 'POST', body: JSON.stringify(corpo) }); avisar('Projeto criado e ativo.'); await carregarProjetos(); } catch (e) { avisar(e.message); }
            },
          }, 'Criar')),
      ),
    );
  }

  function desenharLista() {
    const lista = document.getElementById('projeto-lista');
    if (!lista) return;
    limpar(lista);
    const modelo = projetoUi.carregando
      ? T.estadoDaTela({ carregando: true })
      : projetoUi.erro ? T.estadoDaTela({ erro: projetoUi.erro }) : T.modeloProjetos(projetoUi.resp, projetoUi.busca);
    for (const aviso of modelo.avisos ?? []) lista.append(h('p', { class: 'estado-tela estado-aviso' }, aviso));
    if (!desenharEstado(lista, modelo, 'Nenhum projeto encontrado.')) return;
    for (const p of modelo.itens) {
      lista.append(h('div', { class: `cartao${p.ativo ? ' cartao-ativo' : ''}` },
        h('div', { class: 'cartao-corpo' },
          h('strong', {}, p.id),
          h('span', { class: 'pill pill-muted' }, p.origem === 'github' ? 'GitHub' : 'Local'),
          h('span', { class: `pill ${p.harness.startsWith('com') ? 'pill-ok' : 'pill-muted'}` }, p.harness),
          p.ativo ? h('span', { class: 'pill pill-ativo' }, 'ativo') : null),
        p.ativo ? null : h('button', { class: 'btn-small', type: 'button', onclick: () => escolherProjeto(p) }, 'Escolher')));
    }
  }

  renderizadores.set('projeto', carregarProjetos);

  // ---- T083 · Sessão principal ----
  const sessaoUi = { resp: null, config: null, aprovacao: null, carregando: false, erro: null, ocupado: false, ultimo: '' };

  async function carregarSessao() {
    sessaoUi.carregando = true;
    sessaoUi.erro = null;
    desenharSessao();
    try {
      sessaoUi.resp = await api('/api/sessao');
      // Config e aprovação vêm do estado do harness; projeto sem .harness/ ainda mostra o chat.
      const hz = await api('/api/harness').catch(() => null);
      sessaoUi.config = hz?.config ?? null;
      sessaoUi.aprovacao = hz?.aprovacao ?? null;
    } catch (e) {
      sessaoUi.erro = e.message;
    }
    sessaoUi.carregando = false;
    desenharSessao();
  }

  async function executarAcaoSessao(acao, args) {
    const req = T.requisicaoSessao(acao, args);
    if (!req) return avisar(acao === 'aprovar' ? 'Marque a confirmação antes de aprovar.' : 'Ação indisponível ou dados incompletos.');
    sessaoUi.ocupado = true;
    desenharSessao();
    try {
      const r = await api(req.rota, { method: 'POST', body: JSON.stringify(req.corpo) });
      if (acao === 'quebrar') sessaoUi.ultimo = T.resumoQuebra(r);
      else if (acao === 'revisar') sessaoUi.ultimo = T.resumoRevisao(r);
      else if (acao === 'grill-proxima') sessaoUi.ultimo = r.pergunta ? `Pergunta: ${r.pergunta}` : '';
      else if (acao === 'aprovar') sessaoUi.ultimo = 'Aprovação registrada.';
      else if (acao === 'pular') sessaoUi.ultimo = `Etapa pulada: ${req.corpo.etapa}`;
      else sessaoUi.ultimo = '';
    } catch (e) {
      sessaoUi.ultimo = `Falhou: ${e.message}`;
    }
    sessaoUi.ocupado = false;
    await carregarSessao();
  }

  function desenharSessao() {
    const raiz = limpar(painelTela('sessao'));
    raiz.append(h('h2', {}, 'Sessão principal'));
    raiz.append(h('div', { class: 'tela-barra' },
      h('span', { class: 'pill', id: 'sessao-principal' }, T.indicadorPrincipal(sessaoUi.config)),
      h('span', { class: 'pill pill-muted', id: 'sessao-aprovacao' }, T.textoAprovacao(sessaoUi.aprovacao)),
      h('button', { class: 'btn-small', type: 'button', onclick: () => carregarSessao() }, 'Atualizar')));

    const caixa = h('div', { class: 'chat-lista', id: 'chat-lista' });
    raiz.append(caixa);
    const modelo = sessaoUi.carregando
      ? { chat: T.estadoDaTela({ carregando: true }), contexto: [], grill: {} }
      : sessaoUi.erro ? { chat: T.estadoDaTela({ erro: sessaoUi.erro }), contexto: [], grill: {} } : T.modeloSessao(sessaoUi.resp);
    if (desenharEstado(caixa, modelo.chat, 'Sem mensagens ainda. Escreva abaixo para começar a conversa.')) {
      for (const m of modelo.chat.itens) {
        caixa.append(h('div', { class: `chat-msg chat-${m.papel}` }, h('span', { class: 'chat-papel' }, m.papel), h('p', {}, m.texto)));
      }
    }
    if (sessaoUi.erro) return;

    const campo = h('textarea', { id: 'sessao-mensagem', placeholder: 'Mensagem para o agente principal', 'aria-label': 'Mensagem' });
    raiz.append(
      campo,
      h('div', { class: 'tela-barra' },
        h('button', { class: 'btn-primary', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('enviar', { mensagem: campo.value }) }, sessaoUi.ocupado ? 'Aguarde…' : 'Enviar'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, title: 'Cola o texto do campo como contexto da sessão', onclick: () => executarAcaoSessao('contexto-texto', { texto: campo.value }) }, 'Colar como contexto'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('contexto-limpar') }, 'Limpar contexto')),
      h('p', { class: 'tela-nota', id: 'sessao-contexto' }, modelo.contexto.length ? `Contexto: ${modelo.contexto.join('; ')}` : 'Contexto: vazio'),
      h('h3', {}, 'Grill'),
      h('p', { class: 'tela-nota', id: 'sessao-grill' }, modelo.grill.pendente ? `Pergunta pendente: ${modelo.grill.pendente}` : `Sem pergunta pendente (${modelo.grill.respondidas ?? 0} respondidas)`),
      h('div', { class: 'tela-barra' },
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('grill-proxima') }, 'Próxima pergunta'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('grill-responder', { texto: campo.value }) }, 'Responder com o texto'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('grill-pular') }, 'Pular pergunta'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('gerar') }, 'Gerar spec e plano')),
      h('h3', {}, 'Plano'),
      h('div', { class: 'tela-barra' },
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('revisar') }, 'Revisar (instância independente)'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('quebrar') }, 'Quebrar em tarefas'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('pular', { etapa: 'contexto' }) }, 'Pular contexto'),
        h('button', { class: 'btn-small', type: 'button', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('pular', { etapa: 'grill' }) }, 'Pular grill')),
      h('div', { class: 'tela-barra' }, (() => {
        const conf = h('input', { type: 'checkbox', id: 'sessao-confirma-aprovar' });
        return [
          h('label', { class: 'check-row' }, conf, h('span', {}, 'Li a spec e o plano e quero aprovar')),
          h('button', { class: 'btn-primary', type: 'button', id: 'sessao-aprovar', disabled: sessaoUi.ocupado, onclick: () => executarAcaoSessao('aprovar', { confirmado: conf.checked === true }) }, 'Aprovar plano'),
        ];
      })()),
      h('p', { class: 'tela-nota', id: 'sessao-ultimo', role: 'status' }, sessaoUi.ultimo),
    );
  }

  renderizadores.set('sessao', carregarSessao);

  // ---- T084 · Tarefas e agentes (eventos ao vivo em /ws/eventos, RF-128) ----
  const tarefasUi = { ao_vivo: T.estadoInicialAoVivo([]), agentes: null, handoff: null, carregando: false, erro: null, ultimo: '', canal: 'desligado', socket: null, timerReconexao: null };

  async function carregarTarefas() {
    tarefasUi.carregando = true;
    tarefasUi.erro = null;
    desenharTarefas();
    try {
      const [lista, exec] = await Promise.all([api('/api/harness/tarefas'), api('/api/execucao')]);
      tarefasUi.ao_vivo = { ...T.estadoInicialAoVivo(lista.tarefas), avisos: tarefasUi.ao_vivo.avisos, ultimoId: tarefasUi.ao_vivo.ultimoId };
      tarefasUi.agentes = exec;
      tarefasUi.handoff = await api('/api/harness/handoff').catch(() => null);
    } catch (e) {
      tarefasUi.erro = e.message;
    }
    tarefasUi.carregando = false;
    desenharTarefas();
    abrirCanalEventos();
  }

  function abrirCanalEventos() {
    if (tarefasUi.socket || !estado.token) return;
    let ws;
    try { ws = new WebSocket(T.urlEventos(window.location, estado.token)); } catch { return; }
    tarefasUi.socket = ws;
    ws.addEventListener('open', () => { tarefasUi.canal = 'ao vivo'; atualizarCanal(); });
    ws.addEventListener('message', (m) => {
      let ev;
      try { ev = JSON.parse(m.data); } catch { return; }
      const antes = tarefasUi.ao_vivo;
      tarefasUi.ao_vivo = T.aplicarEvento(antes, ev);
      if (tarefasUi.ao_vivo === antes) return;
      if (tarefasUi.ao_vivo.recarregar && estado.telaAtual === 'tarefas') carregarTarefas();
      else if (estado.telaAtual === 'tarefas') desenharTarefas();
    });
    ws.addEventListener('close', () => {
      tarefasUi.socket = null;
      tarefasUi.canal = 'reconectando…';
      atualizarCanal();
      clearTimeout(tarefasUi.timerReconexao);
      tarefasUi.timerReconexao = setTimeout(abrirCanalEventos, 3000);
    });
  }

  function atualizarCanal() {
    const pill = document.getElementById('tarefas-canal');
    if (pill) pill.textContent = tarefasUi.canal;
  }

  async function executarAcaoTarefa(acao, id, args) {
    const req = T.requisicaoTarefa(acao, id, args);
    if (!req) return avisar('Dados incompletos para esta ação.');
    try {
      await api(req.rota, { method: 'POST', body: JSON.stringify(req.corpo) });
      tarefasUi.ultimo = `${id}: ${acao} feito.`;
    } catch (e) {
      tarefasUi.ultimo = `${id}: ${acao} falhou: ${e.message}`;
    }
    await carregarTarefas();
  }

  async function postarExecucao(rota, corpo, ok) {
    try {
      await api(rota, { method: 'POST', body: JSON.stringify(corpo) });
      tarefasUi.ultimo = ok;
    } catch (e) {
      tarefasUi.ultimo = `Falhou: ${e.message}`;
    }
    await carregarTarefas();
  }

  function desenharTarefas() {
    const raiz = limpar(painelTela('tarefas'));
    raiz.append(h('h2', {}, 'Tarefas e agentes'));
    raiz.append(h('div', { class: 'tela-barra' },
      h('span', { class: 'pill', id: 'tarefas-canal', title: 'Canal de eventos ao vivo' }, tarefasUi.canal),
      h('button', { class: 'btn-small', type: 'button', onclick: () => carregarTarefas() }, 'Atualizar')));

    const avisos = h('ul', { class: 'avisos-troca', id: 'tarefas-avisos', 'aria-live': 'polite' });
    for (const a of tarefasUi.ao_vivo.avisos) avisos.append(h('li', {}, h('span', { class: 'pill pill-muted' }, a.em), ' ', a.texto));
    raiz.append(h('h3', {}, 'Avisos de troca'), avisos);
    if (!tarefasUi.ao_vivo.avisos.length) avisos.append(h('li', { class: 'tela-nota' }, 'Nenhuma troca nesta sessão.'));

    const agentes = T.modeloAgentes(tarefasUi.agentes);
    desenharAgentes(raiz, agentes);

    raiz.append(h('h3', {}, 'Tarefas'));
    const area = h('div', { class: 'tela-lista', id: 'tarefas-lista' });
    raiz.append(area);
    const modelo = tarefasUi.carregando
      ? { ...T.estadoDaTela({ carregando: true }), grupos: [] }
      : tarefasUi.erro ? { ...T.estadoDaTela({ erro: tarefasUi.erro }), grupos: [] } : T.modeloTarefas(tarefasUi.ao_vivo.tarefas);
    if (desenharEstado(area, modelo, 'Nenhuma tarefa ainda. Use "Quebrar em tarefas" na Sessão principal.')) {
      for (const g of modelo.grupos) {
        area.append(h('h4', { class: 'grupo-titulo' }, `${g.rotulo} (${g.itens.length})`));
        for (const t of g.itens) area.append(cartaoTarefa(t, agentes));
      }
    }
    const ho = T.modeloHandoff(tarefasUi.handoff);
    raiz.append(h('h3', {}, 'Handoff atual'));
    if (ho.fase === 'vazio') raiz.append(h('p', { class: 'tela-nota', id: 'tarefas-handoff' }, 'Nenhum handoff gravado ainda.'));
    else raiz.append(h('div', { id: 'tarefas-handoff' }, ho.avisos.map((a) => h('p', { class: 'tela-nota' }, a)), h('pre', { class: 'doc-texto' }, ho.texto)));
    raiz.append(h('p', { class: 'tela-nota', id: 'tarefas-ultimo', role: 'status' }, tarefasUi.ultimo));
  }

  function desenharAgentes(raiz, agentes) {
    raiz.append(h('h3', {}, 'Agentes (ordem de fallback)'));
    const bloco = h('div', { class: 'tela-lista', id: 'agentes-lista' });
    raiz.append(bloco);
    if (!desenharEstado(bloco, agentes.fase === 'vazio' && tarefasUi.carregando ? T.estadoDaTela({ carregando: true }) : agentes, 'Nenhum agente escolhido para este projeto.')) return;
    agentes.itens.forEach((a, i) => {
      bloco.append(h('div', { class: 'cartao' },
        h('div', { class: 'cartao-corpo' }, h('strong', {}, a.rotulo), h('span', { class: `pill ${a.situacao === 'conectado' ? 'pill-ativo' : 'pill-muted'}`, 'data-situacao': a.agente }, a.situacao)),
        h('div', { class: 'tela-barra' },
          h('button', { class: 'btn-small', type: 'button', 'aria-label': `Subir ${a.agente}`, disabled: i === 0, onclick: () => postarExecucao('/api/execucao/agentes', T.corpoOrdemAgentes(tarefasUi.agentes.agentes, i, -1), 'Ordem atualizada.') }, '↑'),
          h('button', { class: 'btn-small', type: 'button', 'aria-label': `Descer ${a.agente}`, disabled: i === agentes.itens.length - 1, onclick: () => postarExecucao('/api/execucao/agentes', T.corpoOrdemAgentes(tarefasUi.agentes.agentes, i, 1), 'Ordem atualizada.') }, '↓'))));
    });
    const trocas = T.modeloTrocas(tarefasUi.agentes?.trocas);
    bloco.append(h('h4', { class: 'grupo-titulo' }, 'Últimas trocas (auditoria)'));
    const listaTrocas = h('ul', { class: 'avisos-troca', id: 'agentes-trocas' });
    if (trocas.fase === 'vazio') listaTrocas.append(h('li', { class: 'tela-nota' }, 'Nenhuma troca registrada.'));
    for (const linha of trocas.itens) listaTrocas.append(h('li', {}, linha));
    bloco.append(listaTrocas);
    bloco.append(h('p', { class: 'tela-nota' }, agentes.emExecucao ? `Em execução: ${agentes.emExecucao}` : 'Nenhum agente em execução.'));

    const aviso = tarefasUi.agentes?.perfilAmplo?.aviso;
    const conf = h('input', { type: 'checkbox', id: 'perfil-amplo-confirma' });
    bloco.append(h('div', { class: 'cartao cartao-coluna', id: 'perfil-amplo' },
      h('strong', {}, `Perfil amplo: ${agentes.perfilAmplo ? 'habilitado' : 'desabilitado'}`),
      aviso ? h('p', { class: 'tela-nota' }, aviso.titulo) : null,
      aviso ? h('p', { class: 'tela-nota' }, aviso.sandbox) : null,
      aviso ? h('ul', {}, (aviso.vetores ?? []).map((v) => h('li', { class: 'tela-nota' }, v))) : null,
      aviso ? h('p', { class: 'tela-nota' }, aviso.efeito) : null,
      agentes.perfilAmplo
        ? h('button', { class: 'btn-small', type: 'button', onclick: () => postarExecucao('/api/execucao/perfil-amplo', T.corpoPerfilAmplo('desabilitar', false), 'Perfil amplo desabilitado.') }, 'Desabilitar')
        : h('div', { class: 'tela-barra' },
          h('label', { class: 'check-row' }, conf, h('span', {}, 'Li o aviso e quero habilitar')),
          h('button', {
            class: 'btn-small btn-danger', type: 'button', onclick: () => {
              const corpo = T.corpoPerfilAmplo('habilitar', conf.checked === true);
              if (!corpo) return avisar('Marque a confirmação depois de ler o aviso.');
              postarExecucao('/api/execucao/perfil-amplo', corpo, 'Perfil amplo habilitado.');
            },
          }, 'Habilitar'))));
  }

  function cartaoTarefa(t, agentes) {
    const bruta = tarefasUi.ao_vivo.tarefas.find((x) => x.id === t.id);
    const seletor = h('select', { 'aria-label': `Agente para ${t.id}` }, agentes.itens.map((a) => h('option', { value: a.agente }, a.rotulo.replace(/^\d+\. /, ''))));
    const escolhido = () => agentes.itens.find((a) => a.agente === seletor.value);
    const rotulos = { delegar: 'Delegar', iniciar: 'Iniciar', parar: 'Parar', redirecionar: 'Redirecionar', concluir: 'Concluir (validar)', integrar: 'Repetir integração' };
    const precisaAgente = (a) => a === 'delegar' || a === 'redirecionar';
    const acoes = T.acoesDaTarefa(bruta);
    const passagem = t.status === 'em_andamento' ? T.passagemDaTarefa(tarefasUi.ao_vivo, t.id) : null;
    return h('div', { class: 'cartao cartao-coluna', 'data-tarefa': t.id },
      h('div', { class: 'cartao-corpo' },
        h('strong', {}, t.id), h('span', {}, t.titulo),
        h('span', { class: 'pill pill-muted' }, t.responsavel),
        h('span', { class: 'pill pill-muted' }, t.criterios),
        tarefasUi.ao_vivo.situacaoPorTarefa[t.id] ? h('span', { class: 'pill pill-ativo' }, `agente: ${tarefasUi.ao_vivo.situacaoPorTarefa[t.id]}`) : null),
      h('p', { class: 'tela-nota' }, `Último evento: ${tarefasUi.ao_vivo.ultimoPorTarefa[t.id] ?? t.ultimoEvento}`),
      passagem ? h('p', { class: 'tela-nota' }, `Handoff (última passagem): ${passagem}`) : null,
      acoes.length ? h('div', { class: 'tela-barra' },
        acoes.some(precisaAgente) && agentes.itens.length ? seletor : null,
        acoes.map((a) => h('button', {
          class: 'btn-small', type: 'button',
          onclick: () => executarAcaoTarefa(a, t.id, precisaAgente(a) ? { agente: escolhido()?.agente, modelo: escolhido()?.modelo } : {}),
        }, rotulos[a]))) : null);
  }

  renderizadores.set('tarefas', carregarTarefas);

  // ---- T085 · Memória e plano ----
  const memoriaUi = { harness: null, plano: null, handoff: null, corpos: new Map(), carregando: false, erro: null };

  async function carregarMemoria() {
    memoriaUi.carregando = true;
    memoriaUi.erro = null;
    desenharMemoria();
    try {
      memoriaUi.harness = await api('/api/harness');
      memoriaUi.plano = memoriaUi.harness.inicializado ? await api('/api/harness/plano') : null;
      memoriaUi.handoff = memoriaUi.harness.inicializado ? await api('/api/harness/handoff').catch(() => null) : null;
      memoriaUi.corpos = new Map();
    } catch (e) {
      memoriaUi.erro = e.message;
    }
    memoriaUi.carregando = false;
    desenharMemoria();
  }

  function blocoTexto(titulo, texto, vazio) {
    return h('details', { class: 'doc' },
      h('summary', {}, titulo),
      texto ? h('pre', { class: 'doc-texto' }, texto) : h('p', { class: 'tela-nota' }, vazio));
  }

  /** Busca o corpo do fato só ao abrir o bloco; o texto entra por textContent (nunca como HTML). */
  async function carregarCorpoFato(slug, destino) {
    const rota = T.rotaDoFato(slug);
    if (!rota) { destino.textContent = 'Slug inválido.'; return; }
    if (memoriaUi.corpos.has(slug)) { destino.textContent = memoriaUi.corpos.get(slug); return; }
    destino.textContent = 'Carregando…';
    try {
      const r = await api(rota);
      const texto = r.redigido ? `${r.texto}\n[segredo redigido pelo servidor]` : r.texto;
      memoriaUi.corpos.set(slug, texto);
      destino.textContent = texto;
    } catch (e) {
      destino.textContent = `Não foi possível ler o fato: ${e.message}`;
    }
  }

  function desenharFatos(titulo, fatos) {
    return [
      h('h3', {}, `${titulo} (${fatos.length})`),
      ...fatos.map((f) => {
        const corpo = h('pre', { class: 'doc-texto', 'data-corpo': f.slug });
        const bloco = h('details', { class: 'doc', 'data-fato': f.slug },
          h('summary', {}, f.titulo),
          h('p', { class: 'tela-nota' }, `${f.tipo} · ${f.data}`),
          h('p', { class: 'tela-nota' }, f.resumo || 'Sem resumo no índice.'),
          h('p', { class: 'tela-nota' }, `Arquivo: memory/${f.slug}.md`),
          corpo);
        bloco.addEventListener('toggle', () => { if (bloco.open) carregarCorpoFato(f.slug, corpo); });
        return bloco;
      }),
    ];
  }

  function desenharMemoria() {
    const raiz = limpar(painelTela('memoria'));
    raiz.append(h('h2', {}, 'Memória e plano'), h('div', { class: 'tela-barra' },
      h('button', { class: 'btn-small', type: 'button', onclick: () => carregarMemoria() }, 'Atualizar')));
    const area = h('div', { id: 'memoria-area' });
    raiz.append(area);
    const base = memoriaUi.carregando
      ? T.estadoDaTela({ carregando: true })
      : memoriaUi.erro ? T.estadoDaTela({ erro: memoriaUi.erro }) : T.modeloHarness(memoriaUi.harness);
    if (!desenharEstado(area, base, 'Este projeto ainda não tem .harness/. Inicialize pela tela Projeto ou pela Sessão principal.')) return;

    const mem = T.modeloMemoria(memoriaUi.harness.memoriaIndice);
    const des = T.modeloDesvios(memoriaUi.harness.desvios);
    const plano = T.modeloPlano(memoriaUi.plano);

    area.append(h('h3', {}, 'Desvios do contrato'));
    const caixaDesvios = h('ul', { class: 'lista-desvios', id: 'memoria-desvios' });
    area.append(caixaDesvios);
    if (des.fase === 'vazio') caixaDesvios.append(h('li', { class: 'tela-nota' }, '.harness/ confere com o contrato: nenhum desvio.'));
    for (const d of des.itens) caixaDesvios.append(h('li', { class: 'desvio' }, d.texto));

    area.append(
      h('h3', {}, 'Plano'),
      h('p', { class: 'tela-nota', id: 'plano-aprovacao' }, plano.aprovacao),
      h('p', { class: 'tela-nota' }, 'A aprovação é feita na tela Sessão principal.'),
      plano.puladas.length ? h('p', { class: 'tela-nota' }, `Etapas puladas: ${plano.puladas.join(', ')}`) : null,
      blocoTexto('spec.md', plano.spec, 'Ainda não há spec.'),
      blocoTexto('plan.md', plano.plano, 'Ainda não há plano.'),
      h('details', { class: 'doc' },
        h('summary', {}, plano.revisao.resumo),
        plano.revisao.linhas.length ? h('ul', {}, plano.revisao.linhas.map((l) => h('li', { class: 'tela-nota' }, l))) : h('p', { class: 'tela-nota' }, 'Sem itens de revisão.')),
      (() => {
        const ho = T.modeloHandoff(memoriaUi.handoff);
        return ho.fase === 'vazio'
          ? h('p', { class: 'tela-nota', id: 'memoria-handoff' }, 'Handoff atual: nenhum handoff gravado ainda.')
          : h('details', { class: 'doc', id: 'memoria-handoff' }, h('summary', {}, 'Handoff atual'), ho.avisos.map((a) => h('p', { class: 'tela-nota' }, a)), h('pre', { class: 'doc-texto' }, ho.texto));
      })(),
    );

    if (mem.fase === 'vazio') {
      area.append(h('h3', {}, 'Memória'), h('p', { class: 'estado-tela estado-vazio' }, 'Nenhum fato registrado na memória do projeto.'));
    } else {
      area.append(h('h3', {}, 'Memória'), ...desenharFatos('Ativos', mem.ativos), ...desenharFatos('Arquivados', mem.arquivados));
    }
  }

  renderizadores.set('memoria', carregarMemoria);

  // Inicialização
  async function iniciar() {
    try {
      const dados = await api('/api/bootstrap');
      estado.token = dados.token;
      estado.perfis = dados.perfis || [];
      estado.harness = dados.harness || estado.harness;
      estado.github = dados.github || estado.github;
      estado.workspaces = dados.workspaces || estado.workspaces;
      if (dados.painelIaUrl) el.linkPainelIa.href = dados.painelIaUrl;

      renderizarCardsEFormularios();

      for (const termInfo of dados.terminais || []) {
        montarAba(termInfo);
      }
      if (estado.abas.size > 0) {
        const primeira = Array.from(estado.abas.keys())[0];
        ativarAba(primeira);
      } else {
        renderizarBarraAbas();
        atualizarToolbarAtiva();
      }
      // Primeiro acesso: primeiro escolhe os agentes e a forma de conexão; o GitHub abre depois.
      if (!dados.agentes?.configurado) {
        abrirModalAgentes(1);
      } else if (estado.abas.size === 0 && (estado.workspaces?.repositorios || []).length === 0) {
        abrirModalGithub();
      }
    } catch (e) {
      el.statusConexao.textContent = `Falha ao conectar: ${e.message}`;
      avisar(`Erro na inicialização: ${e.message}`);
    }
  }

  // ---- Agentes: escolha dos agentes e forma de conexão (primeiro acesso e depois, pelo botão Agentes)
  const agentesEstado = { dados: null };
  const escaparHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function mostrarPasso(n) {
    document.getElementById('agentes-passo-1').classList.toggle('hidden', n !== 1);
    document.getElementById('agentes-passo-2').classList.toggle('hidden', n !== 2);
  }

  function renderizarSelecaoAgentes() {
    const lista = document.getElementById('agentes-lista-selecao');
    const marcados = new Set(agentesEstado.dados?.selecionados || []);
    lista.innerHTML = (agentesEstado.dados?.agentes || []).map((a) => `
      <label class="agente-cartao">
        <input type="checkbox" value="${escaparHtml(a.id)}" ${marcados.has(a.id) ? 'checked' : ''} />
        <span><strong>${escaparHtml(a.nome)}</strong></span>
      </label>`).join('');
  }

  function renderizarConexoesAgentes() {
    const area = document.getElementById('agentes-conexoes');
    const selecionados = (agentesEstado.dados?.agentes || []).filter((a) => a.selecionado);
    if (selecionados.length === 0) {
      area.innerHTML = '<p class="agentes-texto">Nenhum agente selecionado. Volte e escolha ao menos um.</p>';
      return;
    }
    area.innerHTML = selecionados.map((a) => {
      const metodos = a.metodos.map((m, i) => `
        <label class="agente-metodo">
          <input type="radio" name="metodo-${escaparHtml(a.id)}" value="${escaparHtml(m.id)}" ${i === 0 ? 'checked' : ''} />
          ${escaparHtml(m.rotulo)}${m.verificado ? '' : ' <em class="aviso-verificacao">(confirmar na documentação do agente)</em>'}
        </label>`).join('');
      const status = a.conexao
        ? `<div class="agente-status">Conectado: ${escaparHtml(a.conexao.metodo)} <button class="btn-small" type="button" data-desconectar="${escaparHtml(a.id)}">Desconectar</button></div>`
        : '<div class="agente-status">Ainda não conectado</div>';
      return `
        <div class="agente-cartao-grande" data-agente="${escaparHtml(a.id)}">
          <h3>${escaparHtml(a.nome)}</h3>
          ${status}
          <div class="agente-metodos">${metodos}</div>
          <input type="password" class="agente-chave" autocomplete="off" placeholder="Cole a chave ou o token (quando a forma pedir)" />
          <div class="agente-acoes">
            <button class="btn-small" type="button" data-salvar="${escaparHtml(a.id)}">Salvar conexão</button>
            <button class="btn-small" type="button" data-login="${escaparHtml(a.id)}">Abrir login no terminal</button>
          </div>
          <p class="agentes-texto" data-ajuda="${escaparHtml(a.id)}"></p>
        </div>`;
    }).join('');
    area.querySelectorAll('[data-salvar]').forEach((b) => b.addEventListener('click', () => salvarConexaoAgente(b.dataset.salvar)));
    area.querySelectorAll('[data-login]').forEach((b) => b.addEventListener('click', () => abrirLoginAgente(b.dataset.login)));
    area.querySelectorAll('[data-desconectar]').forEach((b) => b.addEventListener('click', () => desconectarAgente(b.dataset.desconectar)));
    area.querySelectorAll('.agente-metodos input[type=radio]').forEach((r) => r.addEventListener('change', () => atualizarAjudaAgente(r.name.replace('metodo-', ''))));
    selecionados.forEach((a) => atualizarAjudaAgente(a.id));
  }

  function metodoEscolhido(agenteId) {
    const agente = agentesEstado.dados.agentes.find((a) => a.id === agenteId);
    const marcado = document.querySelector(`input[name="metodo-${CSS.escape(agenteId)}"]:checked`);
    return agente?.metodos.find((m) => m.id === marcado?.value) || null;
  }

  function atualizarAjudaAgente(agenteId) {
    const metodo = metodoEscolhido(agenteId);
    const cartao = document.querySelector(`[data-agente="${CSS.escape(agenteId)}"]`);
    if (!cartao || !metodo) return;
    cartao.querySelector('.agente-chave').style.display = metodo.tipo === 'terminal' ? 'none' : '';
    cartao.querySelector('[data-login]').style.display = metodo.temLogin || metodo.tipo === 'terminal' || metodo.tipo === 'terminal-e-chave' ? '' : 'none';
    cartao.querySelector('[data-ajuda]').textContent = metodo.instrucao;
  }

  async function abrirModalAgentes(passo = 1) {
    const dialogo = document.getElementById('modal-agentes');
    if (!dialogo.open) dialogo.showModal();
    try {
      const r = await api('/api/agentes');
      agentesEstado.dados = r.agentes;
    } catch (e) {
      avisar(`Não foi possível carregar os agentes: ${e.message}`);
      return;
    }
    renderizarSelecaoAgentes();
    renderizarConexoesAgentes();
    mostrarPasso(passo);
  }

  async function avancarSelecaoAgentes() {
    const ids = Array.from(document.querySelectorAll('#agentes-lista-selecao input:checked')).map((c) => c.value);
    if (ids.length === 0) {
      avisar('Escolha ao menos um agente para continuar.');
      return;
    }
    try {
      const r = await api('/api/agentes/selecao', { method: 'POST', body: JSON.stringify({ ids }) });
      agentesEstado.dados = r.agentes;
      renderizarConexoesAgentes();
      mostrarPasso(2);
    } catch (e) {
      avisar(e.message);
    }
  }

  async function salvarConexaoAgente(agenteId) {
    const metodo = metodoEscolhido(agenteId);
    const cartao = document.querySelector(`[data-agente="${CSS.escape(agenteId)}"]`);
    const chave = cartao.querySelector('.agente-chave').value;
    try {
      const r = await api('/api/agentes/conexao', {
        method: 'POST',
        body: JSON.stringify({ agente: agenteId, metodo: metodo.id, chave }),
      });
      agentesEstado.dados = r.agentes;
      cartao.querySelector('.agente-chave').value = '';
      renderizarConexoesAgentes();
      avisar(`${metodo.rotulo}: conexão salva.`);
    } catch (e) {
      avisar(e.message);
    }
  }

  async function abrirLoginAgente(agenteId) {
    const metodo = metodoEscolhido(agenteId);
    try {
      const r = await api('/api/agentes/login', {
        method: 'POST',
        body: JSON.stringify({ agente: agenteId, metodo: metodo.id }),
      });
      montarAba(r.terminal);
      ativarAba(r.terminal.id);
      document.getElementById('modal-agentes').close();
      avisar('Terminal de login aberto. Conclua o login nele e, se a forma pedir, cole o token aqui.');
    } catch (e) {
      avisar(e.message);
    }
  }

  async function desconectarAgente(agenteId) {
    try {
      const r = await api(`/api/agentes/conexao/${encodeURIComponent(agenteId)}`, { method: 'DELETE' });
      agentesEstado.dados = r.agentes;
      renderizarConexoesAgentes();
    } catch (e) {
      avisar(e.message);
    }
  }

  document.getElementById('btn-agentes-modal').addEventListener('click', () => abrirModalAgentes());
  document.getElementById('btn-fechar-agentes').addEventListener('click', () => document.getElementById('modal-agentes').close());
  document.getElementById('btn-agentes-avancar').addEventListener('click', () => avancarSelecaoAgentes());
  document.getElementById('btn-agentes-voltar').addEventListener('click', () => mostrarPasso(1));
  document.getElementById('btn-agentes-concluir').addEventListener('click', () => {
    document.getElementById('modal-agentes').close();
    if (agentesEstado.dados?.configurado && (estado.workspaces?.repositorios || []).length === 0) abrirModalGithub();
  });

  iniciar().then(() => {
    if (window.location.hash) mostrarTela(T.telaDoHash(window.location.hash));
  });
})();
