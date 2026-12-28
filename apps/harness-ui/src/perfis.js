import { existsSync as fsExistsSync, readFileSync as fsReadFileSync } from 'node:fs';
import { posix, win32 } from 'node:path';

export function catalogoPerfis(platform = process.platform, env = process.env) {
  const shellCandidatos = platform === 'win32'
    ? [
        { comando: 'pwsh.exe', args: ['-NoLogo'] },
        { comando: 'powershell.exe', args: ['-NoLogo'] },
      ]
    : [{ comando: env.SHELL || 'bash', args: [] }];

  return [
    {
      id: 'claude-code',
      nome: 'Claude Code',
      cor: '#d97757',
      icone: 'C',
      descricao: 'Agente principal (Claude Code CLI)',
      candidatos: [{ comando: 'claude', args: [] }],
    },
    {
      id: 'antigravity',
      nome: 'Antigravity',
      cor: '#60a5fa',
      icone: 'A',
      descricao: 'Google Antigravity CLI (Gemini)',
      candidatos: [{ comando: 'agy', args: [] }],
    },
    {
      id: 'copilot',
      nome: 'GitHub Copilot',
      cor: '#a78bfa',
      icone: 'G',
      descricao: 'GitHub Copilot CLI',
      candidatos: [
        { comando: 'copilot', args: [] },
        { comando: 'gh', args: ['copilot'] },
      ],
    },
    {
      id: 'shell',
      nome: 'Shell',
      cor: '#34d399',
      icone: '>',
      descricao: platform === 'win32' ? 'Terminal livre (PowerShell)' : 'Terminal livre (Shell)',
      candidatos: shellCandidatos,
    },
  ];
}

export function encontrarExecutavel(comando, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const existsSync = opts.existsSync ?? fsExistsSync;

  if (!comando) return null;
  const pathMod = platform === 'win32' ? win32 : posix;
  if (pathMod.isAbsolute(comando)) return existsSync(comando) ? comando : null;

  const pathEnv = env.PATH || env.Path || '';
  const dirs = pathEnv.split(pathMod.delimiter).filter(Boolean);
  const exts = platform === 'win32'
    ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : [''];

  const temExtensao = platform === 'win32' && /\.[a-z0-9]+$/i.test(comando);
  const sufixos = temExtensao ? [''] : exts.map((e) => e.toLowerCase());

  for (const dir of dirs) {
    for (const ext of sufixos) {
      const candidato = pathMod.join(dir, `${comando}${ext}`);
      if (existsSync(candidato)) return candidato;
      if (platform === 'win32' && ext) {
        const maiusculo = pathMod.join(dir, `${comando}${ext.toUpperCase()}`);
        if (existsSync(maiusculo)) return maiusculo;
      }
    }
  }
  return null;
}

// Extensões que o Windows executa direto, sem cmd.exe.
const EXT_NATIVAS = ['.exe', '.com'];

// Linha de execução do shim gerado pelo cmd-shim do npm, por exemplo:
//   "%_prog%"  "%dp0%\node_modules\pacote\cli.js" %*
// Versões antigas usam %~dp0 no lugar de %dp0%.
const RE_ENTRADA_SHIM = /"(?:%dp0%|%~dp0)\\([^"%\r\n]+\.[cm]?js)"/gi;

// Formato do npm.cmd e do npx.cmd que acompanham o Node no Windows (npm 10/11): a entrada
// vem de SET "NPM_CLI_JS=..." e a execução é "%NODE_EXE%" "%NPM_CLI_JS%" %*. Não há
// regex aqui: o conteúdo inteiro tem de ser IGUAL a este modelo (linha a linha, só
// ignorando CRLF/LF e espaço no fim da linha). Qualquer comando, operador ou variável a
// mais faz o shim ser recusado. A entrada usada é sempre <dir do shim>\node_modules\npm\
// bin\<npm|npx>-cli.js, montada aqui, nunca lida de variável de ambiente.
// O desvio do npm-prefix.js (npm instalado por cima com `npm i -g npm`) não é seguido:
// segui-lo exigiria executar código para descobrir o caminho; usamos o npm do próprio Node.
function modeloShimNpmCli(VAR, bin) {
  return [
    ':: Created by npm, please don\'t edit manually.',
    '@ECHO OFF',
    '',
    'SETLOCAL',
    '',
    'SET "NODE_EXE=%~dp0\\node.exe"',
    'IF NOT EXIST "%NODE_EXE%" (',
    '  SET "NODE_EXE=node"',
    ')',
    '',
    'SET "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"',
    `SET "${VAR}_CLI_JS=%~dp0\\node_modules\\npm\\bin\\${bin}-cli.js"`,
    'FOR /F "delims=" %%F IN (\'CALL "%NODE_EXE%" "%NPM_PREFIX_JS%"\') DO (',
    `  SET "NPM_PREFIX_${VAR}_CLI_JS=%%F\\node_modules\\npm\\bin\\${bin}-cli.js"`,
    ')',
    `IF EXIST "%NPM_PREFIX_${VAR}_CLI_JS%" (`,
    `  SET "${VAR}_CLI_JS=%NPM_PREFIX_${VAR}_CLI_JS%"`,
    ')',
    '',
    `"%NODE_EXE%" "%${VAR}_CLI_JS%" %*`,
  ].join('\n');
}
const SHIMS_NPM_CLI = Object.freeze([
  { modelo: modeloShimNpmCli('NPM', 'npm'), entrada: ['node_modules', 'npm', 'bin', 'npm-cli.js'] },
  { modelo: modeloShimNpmCli('NPX', 'npx'), entrada: ['node_modules', 'npm', 'bin', 'npx-cli.js'] },
]);

function normalizarShim(conteudo) {
  return conteudo.split(/\r?\n/).map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '');
}

function entradaShimNpmCli(conteudo) {
  const normalizado = normalizarShim(conteudo);
  const achado = SHIMS_NPM_CLI.find((s) => s.modelo === normalizado);
  return achado ? win32.join(...achado.entrada) : null;
}

function falha(codigo, erro, detalhes) {
  return { ok: false, erro, codigo, retentavel: false, detalhes };
}

function resolverShimNpm(caminhoShim, opts) {
  const existsSync = opts.existsSync ?? fsExistsSync;
  const readFileSync = opts.readFileSync ?? fsReadFileSync;
  let conteudo;
  try {
    conteudo = String(readFileSync(caminhoShim, 'utf8'));
  } catch (e) {
    return falha('nao_encontrado', `não foi possível ler o shim ${caminhoShim}`, [caminhoShim, e?.code || 'erro_leitura']);
  }
  const entradaNpmCli = entradaShimNpmCli(conteudo);
  const entradas = entradaNpmCli
    ? [entradaNpmCli]
    : [...new Set([...conteudo.matchAll(RE_ENTRADA_SHIM)].map((m) => m[1]))];
  if (entradas.length !== 1) {
    return falha('validacao', `'${caminhoShim}' não é um shim do npm reconhecido; .cmd só roda via shell, que é proibido`, [caminhoShim, 'shim_nao_suportado']);
  }
  const dirShim = win32.dirname(caminhoShim);
  const entrada = win32.resolve(dirShim, entradas[0]);
  const relativo = win32.relative(dirShim, entrada);
  if (!relativo || relativo.startsWith('..') || win32.isAbsolute(relativo)) {
    return falha('validacao', `a entrada do shim ${caminhoShim} sai do diretório do shim`, [caminhoShim, 'entrada_fora_do_shim']);
  }
  if (!existsSync(entrada)) {
    return falha('nao_encontrado', `entrada do shim não encontrada: ${entrada}`, [caminhoShim, entrada]);
  }
  return {
    ok: true,
    comando: opts.execPath ?? process.execPath,
    args: [entrada],
    shell: false,
    origem: 'shim-npm',
  };
}

function classificarWin32(caminho, opts) {
  const ext = win32.extname(caminho).toLowerCase();
  if (EXT_NATIVAS.includes(ext)) {
    return { ok: true, comando: caminho, args: [], shell: false, origem: 'nativo' };
  }
  if (ext === '.cmd') return resolverShimNpm(caminho, opts);
  return falha('validacao', `'${caminho}' exige shell para executar (extensão ${ext || 'vazia'}), o que é proibido`, [caminho, 'exige_shell']);
}

/**
 * Resolve um comando para `{ comando, args }` executável com execFile/spawn
 * SEM shell (RNF-103). No Windows prefere .exe/.com em todo o PATH; um shim
 * .cmd do npm vira `node <entrada.js>`, lido do conteúdo do shim sem executá-lo.
 * Tudo o que exigiria cmd.exe (.bat, .cmd que não é shim do npm) é recusado.
 * Sistema de arquivos, plataforma, PATH e execPath são injetáveis (RNF-105).
 *
 * Sucesso: { ok: true, comando, args, shell: false, origem }
 * Falha:   { ok: false, erro, codigo: 'nao_encontrado' | 'validacao', retentavel: false, detalhes }
 */
export function resolverExecutavel(comando, opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  if (!comando || typeof comando !== 'string') {
    return falha('validacao', 'comando vazio ou inválido', [String(comando)]);
  }

  if (platform !== 'win32') {
    const achado = encontrarExecutavel(comando, opts);
    if (!achado) return falha('nao_encontrado', `executável '${comando}' não encontrado no PATH`, [comando]);
    return { ok: true, comando: achado, args: [], shell: false, origem: 'nativo' };
  }

  if (/\.[a-z0-9]+$/i.test(comando)) {
    const achado = encontrarExecutavel(comando, opts);
    if (!achado) return falha('nao_encontrado', `executável '${comando}' não encontrado no PATH`, [comando]);
    return classificarWin32(achado, opts);
  }

  // Ordem: nativos primeiro (em todo o PATH), depois shim .cmd, depois o resto do PATHEXT (recusado).
  const pathext = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((e) => e.toLowerCase());
  const ordem = [
    ...EXT_NATIVAS.filter((e) => pathext.includes(e)), // .exe antes de .com
    ...(pathext.includes('.cmd') ? ['.cmd'] : []),
    ...pathext.filter((e) => !EXT_NATIVAS.includes(e) && e !== '.cmd'),
  ];
  for (const ext of ordem) {
    const achado = encontrarExecutavel(`${comando}${ext}`, opts);
    if (achado) return classificarWin32(achado, opts);
  }
  return falha('nao_encontrado', `executável '${comando}' não encontrado no PATH`, [comando]);
}

export function listarPerfis(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  return catalogoPerfis(platform, env).map((perfil) => {
    let comandoResolvido = null;
    let args = [];
    for (const c of perfil.candidatos) {
      const r = resolverExecutavel(c.comando, opts);
      if (r.ok) {
        comandoResolvido = r.comando;
        args = [...r.args, ...c.args];
        break;
      }
    }
    return {
      id: perfil.id,
      nome: perfil.nome,
      cor: perfil.cor,
      icone: perfil.icone,
      descricao: perfil.descricao,
      disponivel: Boolean(comandoResolvido),
      comandoResolvido,
      args,
    };
  });
}

export function resolverPerfil(perfilId, opts = {}) {
  const perfis = listarPerfis(opts);
  const encontrado = perfis.find((p) => p.id === perfilId);
  if (!encontrado) {
    throw new Error(`perfil desconhecido: ${perfilId}`);
  }
  if (!encontrado.disponivel) {
    throw new Error(`executável do perfil '${perfilId}' não encontrado no PATH`);
  }
  return {
    perfil: encontrado,
    comando: encontrado.comandoResolvido,
    args: encontrado.args,
  };
}
