#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iniciarEcossistema, abrirUrlNoNavegador } from '../src/orquestrador.js';

const DIR_PACOTE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = JSON.parse(readFileSync(join(DIR_PACOTE, 'package.json'), 'utf8'));

const AJUDA = `sdd-harness v${PKG.version} — Harness SDD multi-agente com conexão GitHub, terminais PTY e Painel de IA

Uso:
  sdd-harness [up] [--porta 4318] [--porta-painel 4317] [--host 127.0.0.1] [--home <dir>] [--no-open]
  sdd-harness ui [--porta 4318] [--host 127.0.0.1] [--home <dir>] [--no-open]
  sdd-harness painel [--porta 4317] [--host 127.0.0.1] [--home <dir>]
  sdd-harness relatorio [--formato md|csv] [--saida <arquivo>]
  sdd-harness snapshot --agente <claude-code|antigravity|copilot> [--colar] [--sessao-pct N] [--semana-pct N]
  sdd-harness bootstrap [diretorio]
  sdd-harness tarefa <id> <iniciar|validar|devolver|bloquear|reprovar|retomar> [--agente A --modelo M] [--motivo T] [--handoff <arquivo>]
  sdd-harness memoria fato --slug S --titulo T --tipo TIPO --fonte F --autor A [--data AAAA-MM-DD] [--corpo TEXTO]
  sdd-harness harness <iniciar --confirmar|validar>
  sdd-harness <estado|memoria|agente|infra|novo-projeto|sincronizar> [argumentos...]
`;

const args = process.argv.slice(2);
if (args[0] === '-v' || args[0] === '--version') {
  process.stdout.write(`${PKG.version}\n`);
  process.exit(0);
}
if (args.includes('-h') || args.includes('--help')) {
  process.stdout.write(AJUDA);
  process.exit(0);
}

const COMANDOS_PYTHON = {
  estado: 'estado.py',
  memoria: 'memoria.py',
  agente: 'agente.py',
  infra: 'infra.py',
  'novo-projeto': 'novo_projeto.py',
  sincronizar: 'sincronizar_agentes.py',
};

const primeiro = args[0] && !args[0].startsWith('-') ? args[0] : 'up';
const resto = args[0] && !args[0].startsWith('-') ? args.slice(1) : args;

if (primeiro === 'tarefa' || primeiro === 'harness' || (primeiro === 'memoria' && resto[0] === 'fato')) {
  const { executarCli } = await import('../src/cli-harness.js');
  process.exit(await executarCli(primeiro, resto));
}

if (primeiro === 'bootstrap') {
  const { inicializarSddNoRepositorio, GerenciadorWorkspaces } = await import('../dist/harness-ui/src/workspaces.js');
  const alvo = resolve(resto[0] || process.cwd());
  const criados = inicializarSddNoRepositorio(alvo);
  const ws = new GerenciadorWorkspaces();
  ws.incluirPastaLocal({ caminho: alvo, inicializarSdd: false });
  process.stdout.write(
    criados.length > 0
      ? `Estrutura SDD inicializada em ${alvo} (${criados.join(', ')})\n`
      : `Estrutura SDD já presente em ${alvo} (repositório registrado no Harness)\n`,
  );
  process.exit(0);
}

if (Object.hasOwn(COMANDOS_PYTHON, primeiro)) {
  const { GerenciadorWorkspaces } = await import('../dist/harness-ui/src/workspaces.js');
  const ws = new GerenciadorWorkspaces();
  const cwdAtivo = ws.listar().ativo?.caminhoLocal || process.cwd();
  const nomeScript = COMANDOS_PYTHON[primeiro];
  const scriptLocal = join(cwdAtivo, 'harness', nomeScript);
  const scriptEmbutido = join(DIR_PACOTE, 'dist', 'python-harness', nomeScript);
  const scriptAlvo = existsSync(scriptLocal) ? scriptLocal : scriptEmbutido;

  for (const binPy of ['python3', 'python']) {
    const r = spawnSync(binPy, [scriptAlvo, ...resto], { cwd: cwdAtivo, stdio: 'inherit', shell: false });
    if (!r.error) process.exit(r.status ?? 0);
  }
  process.stderr.write('Erro: python3/python não encontrado no PATH para executar o comando SDD.\n');
  process.exit(1);
}

function lerFlags(lista) {
  const opcoes = {
    host: process.env.HOST || '127.0.0.1',
    portaUi: Number(process.env.PORTA || 4318),
    portaPainel: Number(process.env.PORTA_PAINEL || 4317),
    homeDir: process.env.SDD_HARNESS_HOME || join(homedir(), '.sdd-harness'),
    raiz: process.cwd(),
    abrir: true,
    formato: 'md',
    saida: '',
    colar: false,
    snap: {},
  };
  for (let i = 0; i < lista.length; i++) {
    const f = lista[i];
    if (f === '--no-open') { opcoes.abrir = false; continue; }
    if (f === '--colar') { opcoes.colar = true; continue; }
    const val = lista[i + 1];
    if (val === undefined) {
      process.stderr.write(`Argumento sem valor: ${f}\n`);
      process.exit(2);
    }
    i++;
    if (f === '--host') opcoes.host = val;
    else if (f === '--porta') { opcoes.portaUi = Number(val); opcoes.portaPainel = Number(val); }
    else if (f === '--porta-painel') opcoes.portaPainel = Number(val);
    else if (f === '--home') opcoes.homeDir = resolve(val);
    else if (f === '--raiz') opcoes.raiz = resolve(val);
    else if (f === '--formato') opcoes.formato = val;
    else if (f === '--saida') opcoes.saida = val;
    else if (f === '--agente') opcoes.snap.agente = val;
    else if (f === '--sessao-pct') opcoes.snap.sessaoPct = val;
    else if (f === '--semana-pct') opcoes.snap.semanaPct = val;
    else if (f === '--reset-sessao') opcoes.snap.resetSessaoEm = val;
    else if (f === '--reset-semana') opcoes.snap.resetSemanaEm = val;
    else if (f === '--nota') opcoes.snap.nota = val;
    else {
      process.stderr.write(`Flag desconhecida: ${f}\n${AJUDA}`);
      process.exit(2);
    }
  }
  return opcoes;
}

const opts = lerFlags(resto);

if (primeiro === 'relatorio') {
  const { configuracao } = await import('../dist/painel-ia/src/app.js');
  const { Persistencia } = await import('../dist/painel-ia/src/persistencia.js');
  const { relatorio } = await import('../dist/painel-ia/src/relatorio.js');
  const cfg = configuracao({ ...process.env, DADOS_DIR: join(opts.homeDir, 'painel-ia') });
  const banco = new Persistencia(cfg.banco);
  const texto = relatorio(banco, { formato: opts.formato });
  banco.fechar();
  if (opts.saida) writeFileSync(opts.saida, texto);
  else process.stdout.write(texto);
  process.exit(0);
}

if (primeiro === 'snapshot') {
  const { configuracao } = await import('../dist/painel-ia/src/app.js');
  const { salvarSnapshotUsage, parsearTextoUsage, mesclarOverridesSnapshot } = await import('../dist/painel-ia/src/snapshot-usage.js');
  const cfg = configuracao({ ...process.env, DADOS_DIR: join(opts.homeDir, 'painel-ia') });
  const dados = opts.colar
    ? mesclarOverridesSnapshot(parsearTextoUsage(readFileSync(0, 'utf8')), opts.snap)
    : opts.snap;
  const reg = salvarSnapshotUsage(cfg.snapshotUsage, dados);
  process.stdout.write(`Snapshot salvo em ${cfg.snapshotUsage}: ${JSON.stringify(reg)}\n`);
  process.exit(0);
}

if (primeiro === 'painel') {
  const { configuracao, iniciar } = await import('../dist/painel-ia/src/app.js');
  const cfg = configuracao({
    ...process.env,
    HOST: opts.host,
    PORTA: String(opts.portaPainel),
    DADOS_DIR: join(opts.homeDir, 'painel-ia'),
  });
  const { srv, parar } = await iniciar(cfg);
  const url = `http://${opts.host}:${srv.address().port}`;
  if (opts.abrir && !process.env.CI) abrirUrlNoNavegador(url);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { parar(); process.exit(0); });
} else if (primeiro === 'ui') {
  const pty = (await import('node-pty')).default;
  const { GerenciadorTerminais } = await import('../dist/harness-ui/src/gerenciador.js');
  const { ConectorGitHub } = await import('../dist/harness-ui/src/github-auth.js');
  const { GerenciadorWorkspaces } = await import('../dist/harness-ui/src/workspaces.js');
  const { criarServidor } = await import('../dist/harness-ui/src/servidor.js');
  const conectorGithub = new ConectorGitHub({ homeDir: opts.homeDir });
  const workspaces = new GerenciadorWorkspaces({ homeDir: opts.homeDir });
  const gerenciador = new GerenciadorTerminais({
    ptyFactory: (c, a, o) => pty.spawn(c, a, o),
    raizPadrao: workspaces.listar().ativo?.caminhoLocal || opts.raiz,
    obterRaizesExtras: () => workspaces.caminhosAutorizados(),
  });
  const srv = criarServidor({
    gerenciador,
    raiz: opts.raiz,
    host: opts.host,
    porta: opts.portaUi,
    conectorGithub,
    workspaces,
  });
  const info = await srv.iniciar();
  process.stdout.write(`SDD Harness UI em ${info.url}\n`);
  if (opts.abrir && !process.env.CI) abrirUrlNoNavegador(info.url);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await srv.parar(); process.exit(0); });
} else if (primeiro === 'up') {
  const eco = await iniciarEcossistema({
    host: opts.host,
    portaUi: restPortaExplicita(resto) ? opts.portaUi : 4318,
    portaPainel: opts.portaPainel,
    homeDir: opts.homeDir,
    raiz: opts.raiz,
    abrirNavegador: opts.abrir,
  });
  process.stdout.write(`SDD Harness ativo!\n  -> Central & Projetos GitHub: ${eco.urlUi}\n  -> Painel de IA (tokens):     ${eco.urlPainel}\n`);
  let encerrando = false;
  for (const s of ['SIGINT', 'SIGTERM']) {
    process.on(s, async () => {
      if (encerrando) return;
      encerrando = true;
      await eco.parar();
      process.exit(0);
    });
  }
} else {
  process.stderr.write(`Subcomando desconhecido: ${primeiro}\n${AJUDA}`);
  process.exit(2);
}

function restPortaExplicita(lista) {
  return lista.includes('--porta');
}
