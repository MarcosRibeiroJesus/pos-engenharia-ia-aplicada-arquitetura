import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import pty from 'node-pty';

// Suprime apenas o ExperimentalWarning do node:sqlite em versões do Node 22
const emitirOriginal = process.emitWarning;
process.emitWarning = (aviso, ...resto) =>
  String(aviso).includes('SQLite') ? undefined : emitirOriginal.call(process, aviso, ...resto);

// Só URL http local, sem caractere que o cmd.exe interprete (`&`, `^`, `%`, `"`, `|`, `<`, `>`): no
// Windows o `start` roda dentro do cmd.exe, que reinterpreta a linha mesmo com `shell: false` (T081).
const URL_LOCAL_RE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}(\/[A-Za-z0-9._~/?=-]*)?$/;

/** A URL pode ir ao navegador do sistema? Exportada para teste. */
export function urlLocalSegura(url) {
  return typeof url === 'string' && URL_LOCAL_RE.test(url);
}

// O parâmetro se chama `execFile` de propósito: a varredura de processos (T081) confere cada chamada.
function abrirCom(execFile, url, plataforma) {
  if (plataforma === 'win32') {
    execFile('cmd.exe', ['/d', '/c', 'start', '', url], { shell: false, windowsHide: true }, () => {});
  } else if (plataforma === 'darwin') {
    execFile('open', [url], { shell: false }, () => {});
  } else {
    execFile('xdg-open', [url], { shell: false }, () => {});
  }
}

/** Abre a URL local no navegador; devolve `false` sem executar nada se a URL não for local e segura. */
export function abrirUrlNoNavegador(url, { plataforma = process.platform, execFile: injetado } = {}) {
  if (!urlLocalSegura(url)) return false;
  try {
    abrirCom(injetado ?? execFile, url, plataforma);
    return true;
  } catch {
    // Em ambientes headless/containers segue sem abrir navegador
    return false;
  }
}

export async function iniciarPainelComFallback(cfgBase, log = console) {
  const { iniciar } = await import('../dist/painel-ia/src/app.js');
  try {
    return await iniciar(cfgBase, log);
  } catch (e) {
    if (e && e.code === 'EADDRINUSE' && cfgBase.porta !== 0) {
      return iniciar({ ...cfgBase, porta: 0 }, log);
    }
    throw e;
  }
}

export async function iniciarEcossistema({
  host = '127.0.0.1',
  portaUi = 4318,
  portaPainel = 4317,
  homeDir = process.env.SDD_HARNESS_HOME || join(homedir(), '.sdd-harness'),
  raiz = process.cwd(),
  abrirNavegador = false,
  ptyFactory = (cmd, cmdArgs, opts) => pty.spawn(cmd, cmdArgs, opts),
  log = console,
} = {}) {
  const home = resolve(homeDir);
  const { configuracao } = await import('../dist/painel-ia/src/app.js');
  const { GerenciadorTerminais } = await import('../dist/harness-ui/src/gerenciador.js');
  const { ConectorGitHub } = await import('../dist/harness-ui/src/github-auth.js');
  const { GerenciadorWorkspaces } = await import('../dist/harness-ui/src/workspaces.js');
  const { criarServidor } = await import('../dist/harness-ui/src/servidor.js');

  const cfgPainel = configuracao({
    ...process.env,
    HOST: host,
    PORTA: String(portaPainel),
    DADOS_DIR: join(home, 'painel-ia'),
  });

  const painel = await iniciarPainelComFallback(cfgPainel, log);
  const portaPainelEfetiva = painel.srv.address().port;
  const urlPainel = `http://${host}:${portaPainelEfetiva}`;

  const conectorGithub = new ConectorGitHub({ homeDir: home });
  const workspaces = new GerenciadorWorkspaces({ homeDir: home });
  const raizInicial = workspaces.listar().ativo?.caminhoLocal || resolve(raiz);

  const gerenciador = new GerenciadorTerminais({
    ptyFactory,
    raizPadrao: raizInicial,
    obterRaizesExtras: () => workspaces.caminhosAutorizados(),
  });

  let servidorUi = criarServidor({
    gerenciador,
    raiz: resolve(raiz),
    host,
    porta: portaUi,
    painelIaUrl: urlPainel,
    conectorGithub,
    workspaces,
  });

  let infoUi;
  try {
    infoUi = await servidorUi.iniciar();
  } catch (e) {
    if (e && e.code === 'EADDRINUSE' && portaUi !== 0) {
      servidorUi = criarServidor({
        gerenciador,
        raiz: resolve(raiz),
        host,
        porta: 0,
        painelIaUrl: urlPainel,
        conectorGithub,
        workspaces,
      });
      infoUi = await servidorUi.iniciar();
    } else {
      painel.parar();
      throw e;
    }
  }

  if (abrirNavegador && !process.env.CI) {
    abrirUrlNoNavegador(infoUi.url);
  }

  return {
    urlUi: infoUi.url,
    urlPainel,
    portaUi: infoUi.porta,
    portaPainel: portaPainelEfetiva,
    tokenUi: infoUi.token,
    async parar() {
      await servidorUi.parar();
      painel.parar();
    },
  };
}
