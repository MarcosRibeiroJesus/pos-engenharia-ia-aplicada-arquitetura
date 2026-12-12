(() => {
  const { Terminal } = window;
  const { FitAddon } = window.FitAddon;

  const estado = {
    token: '',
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
    estado.ativaId = null;
    for (const item of estado.abas.values()) {
      item.pane.classList.remove('active');
    }
    renderizarBarraAbas();
    atualizarToolbarAtiva();
  }

  function ativarAba(id) {
    if (!estado.abas.has(id)) return;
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

  iniciar();
})();
