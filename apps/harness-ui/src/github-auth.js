import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CLIENT_ID_RE = /^[A-Za-z0-9._-]{6,100}$/;

function execPadrao(cmd, args, opts = {}) {
  // `shell: false` depois do spread: nenhuma opção de quem chama liga o shell (T081, RNF-107).
  return execFileAsync(cmd, args, { timeout: 5000, windowsHide: true, ...opts, shell: false });
}

export class ConectorGitHub {
  constructor({
    homeDir = process.env.SDD_HARNESS_HOME || join(homedir(), '.sdd-harness'),
    fetchFn = globalThis.fetch,
    execFileFn = execPadrao,
    defaultClientId = process.env.GITHUB_OAUTH_CLIENT_ID || '',
  } = {}) {
    this.homeDir = resolve(homeDir);
    this.authPath = join(this.homeDir, 'auth.json');
    this.fetchFn = fetchFn;
    this.execFileFn = execFileFn;
    this.defaultClientId = defaultClientId;
    this.tentouAutoGh = false;
  }

  lerArmazenamento() {
    if (!existsSync(this.authPath)) return {};
    try {
      return JSON.parse(readFileSync(this.authPath, 'utf8')) || {};
    } catch {
      return {};
    }
  }

  gravarArmazenamento(dados) {
    mkdirSync(this.homeDir, { recursive: true, mode: 0o700 });
    writeFileSync(this.authPath, `${JSON.stringify(dados, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  statusPublico(dados = this.lerArmazenamento()) {
    const conectado = Boolean(dados.token && dados.usuario?.login);
    return {
      conectado,
      metodo: conectado ? (dados.metodo || 'token') : null,
      usuario: conectado
        ? {
            login: String(dados.usuario.login),
            nome: String(dados.usuario.nome || dados.usuario.name || ''),
            avatarUrl: String(dados.usuario.avatarUrl || dados.usuario.avatar_url || ''),
          }
        : null,
      clientIdConfigurado: Boolean(dados.clientId || this.defaultClientId),
    };
  }

  obterTokenInterno() {
    const dados = this.lerArmazenamento();
    return dados.token ? String(dados.token) : '';
  }

  async consultarUsuario(token) {
    const res = await this.fetchFn('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'sdd-harness-cli',
      },
    });
    if (!res.ok) {
      throw new Error(`Falha ao autenticar no GitHub (HTTP ${res.status})`);
    }
    const u = await res.json();
    if (!u || !u.login) throw new Error('Resposta inválida da API do GitHub');
    return {
      login: String(u.login),
      nome: String(u.name || u.login),
      avatarUrl: String(u.avatar_url || ''),
    };
  }

  async obterStatus({ tentarGhAutomatico = true } = {}) {
    const atual = this.lerArmazenamento();
    if (atual.token && atual.usuario?.login) {
      return this.statusPublico(atual);
    }
    if (tentarGhAutomatico && !this.tentouAutoGh) {
      this.tentouAutoGh = true;
      try {
        return await this.conectarViaGhCli();
      } catch {
        // segue desconectado sem bloquear o bootstrap
      }
    }
    return this.statusPublico(atual);
  }

  async conectarViaGhCli() {
    let stdout = '';
    try {
      const r = await this.execFileFn('gh', ['auth', 'token']);
      stdout = String(r?.stdout || '').trim();
    } catch {
      throw new Error('GitHub CLI (gh) não autenticado ou indisponível nesta máquina');
    }
    if (!stdout) throw new Error('GitHub CLI não retornou token ativo');
    const usuario = await this.consultarUsuario(stdout);
    const anterior = this.lerArmazenamento();
    const novo = { ...anterior, token: stdout, metodo: 'gh', usuario, atualizadoEm: new Date().toISOString() };
    this.gravarArmazenamento(novo);
    return this.statusPublico(novo);
  }

  async salvarToken(tokenBruto) {
    const token = String(tokenBruto || '').trim();
    if (token.length < 10) throw new Error('Token do GitHub inválido ou vazio');
    const usuario = await this.consultarUsuario(token);
    const anterior = this.lerArmazenamento();
    const novo = { ...anterior, token, metodo: 'token', usuario, atualizadoEm: new Date().toISOString() };
    this.gravarArmazenamento(novo);
    return this.statusPublico(novo);
  }

  async iniciarDeviceFlow({ clientId } = {}) {
    const anterior = this.lerArmazenamento();
    const cid = String(clientId || anterior.clientId || this.defaultClientId || '').trim();
    if (!CLIENT_ID_RE.test(cid)) {
      throw new Error('Informe um OAuth App Client ID válido do GitHub (ou conecte via GitHub CLI / Token)');
    }
    const body = new URLSearchParams({ client_id: cid, scope: 'repo read:org' });
    const res = await this.fetchFn('https://github.com/login/device/code', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'sdd-harness-cli',
      },
      body: body.toString(),
    });
    if (!res.ok) throw new Error(`Falha ao iniciar Device Flow no GitHub (HTTP ${res.status})`);
    const d = await res.json();
    if (!d.device_code || !d.user_code) {
      throw new Error(d.error_description || 'Device Flow indisponível para este Client ID');
    }
    this.gravarArmazenamento({ ...anterior, clientId: cid });
    return {
      clientId: cid,
      deviceCode: String(d.device_code),
      userCode: String(d.user_code),
      verificationUri: String(d.verification_uri || 'https://github.com/login/device'),
      interval: Number(d.interval || 5),
      expiresIn: Number(d.expires_in || 900),
    };
  }

  async confirmarDeviceFlow({ clientId, deviceCode } = {}) {
    const anterior = this.lerArmazenamento();
    const cid = String(clientId || anterior.clientId || this.defaultClientId || '').trim();
    const dcode = String(deviceCode || '').trim();
    if (!CLIENT_ID_RE.test(cid) || !dcode) {
      throw new Error('clientId e deviceCode são obrigatórios');
    }
    const body = new URLSearchParams({
      client_id: cid,
      device_code: dcode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    const res = await this.fetchFn('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'sdd-harness-cli',
      },
      body: body.toString(),
    });
    if (!res.ok) throw new Error(`Falha ao consultar autorização OAuth (HTTP ${res.status})`);
    const d = await res.json();
    if (d.error === 'authorization_pending' || d.error === 'slow_down') {
      return { pendente: true, intervalo: d.error === 'slow_down' ? 10 : 5 };
    }
    if (d.error || !d.access_token) {
      throw new Error(d.error_description || d.error || 'Autorização OAuth não concluída');
    }
    const usuario = await this.consultarUsuario(d.access_token);
    const novo = {
      ...anterior,
      clientId: cid,
      token: String(d.access_token),
      metodo: 'oauth',
      usuario,
      atualizadoEm: new Date().toISOString(),
    };
    this.gravarArmazenamento(novo);
    return { pendente: false, ...this.statusPublico(novo) };
  }

  async listarRepositorios({ busca = '' } = {}) {
    const token = this.obterTokenInterno();
    if (!token) throw new Error('Conecte sua conta do GitHub antes de listar os repositórios');
    const url = 'https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member';
    const res = await this.fetchFn(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'sdd-harness-cli',
      },
    });
    if (!res.ok) throw new Error(`Falha ao listar repositórios no GitHub (HTTP ${res.status})`);
    const brutos = await res.json();
    const termo = String(busca || '').trim().toLowerCase();
    return (Array.isArray(brutos) ? brutos : [])
      .map((r) => ({
        id: String(r.full_name || `${r.owner?.login}/${r.name}`),
        nomeCompleto: String(r.full_name || `${r.owner?.login}/${r.name}`),
        owner: String(r.owner?.login || ''),
        repo: String(r.name || ''),
        privado: Boolean(r.private),
        descricao: String(r.description || ''),
        branchPadrao: String(r.default_branch || 'main'),
        atualizadoEm: String(r.updated_at || ''),
      }))
      .filter((r) => !termo || r.nomeCompleto.toLowerCase().includes(termo) || r.descricao.toLowerCase().includes(termo));
  }

  desconectar() {
    const anterior = this.lerArmazenamento();
    const limpo = anterior.clientId ? { clientId: anterior.clientId } : {};
    this.gravarArmazenamento(limpo);
    return this.statusPublico(limpo);
  }
}
