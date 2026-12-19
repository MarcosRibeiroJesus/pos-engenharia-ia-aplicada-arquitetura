import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PACOTE = resolve(AQUI, '..');
const RAIZ_REPO = resolve(PACOTE, '..', '..');
const DIST = join(PACOTE, 'dist');

const SUBSTITUICOES_GENERICAS = [
  ['pos-engenharia-ia-aplicada-arquitetura', 'sdd-harness-workspace'],
  ['.pos-painel-ia', '.sdd-harness/painel-ia'],
  ['pos-painel-ia', 'sdd-harness painel'],
  ['pos-harness-ui', 'sdd-harness ui'],
  ['03-mcp-regras-cdb', '01-servico-exemplo'],
  ['02-assistente-agendamento', '02-api-exemplo'],
  ['01-recomendacao', '01-core-exemplo'],
  ['01-doom', '01-app-exemplo'],
  ['CURSO-PRIVADO', 'CONFIG-LOCAL'],
];

const TERMOS_PROIBIDOS = [
  'pos-engenharia-ia-aplicada-arquitetura',
  'CURSO-PRIVADO',
  '03-mcp-regras-cdb',
  '02-assistente-agendamento',
  '01-doom',
  '01-recomendacao',
];

// Padrões que nunca podem ir para o pacote público: referência a assinatura de conta, a
// decisões internas do dono (D-0xx) e a plano pessoal. O build reprova se algum aparecer.
const PADROES_PROIBIDOS_PUBLICO = [/assinatura/i, /D-\d{3}/, /Pro do dono/i, /plano Pro\b/i];

function sanitizarTexto(conteudo) {
  let out = conteudo;
  for (const [de, para] of SUBSTITUICOES_GENERICAS) {
    out = out.split(de).join(para);
  }
  // Identificadores internos de decisão (D-0xx) saem do texto publicado.
  out = out.replace(/\s*\(D-\d{3}[^)\n]*\)/g, '');
  out = out.replace(/D-\d{3}:?\s*/g, '');
  return out;
}

// agentes.json do núcleo: a versão pública não traz a nota da conta do dono nem a descrição
// de cota de plano; cada forma de conexão de agente continua descrita pelo catálogo do harness-ui.
function agentesGenerico(texto) {
  const limpa = (valor) => {
    if (Array.isArray(valor)) return valor.map(limpa);
    if (valor && typeof valor === 'object') {
      const saida = {};
      for (const [chave, item] of Object.entries(valor)) {
        if (chave === 'nota') continue;
        saida[chave] = chave === 'cota' ? 'limite de uso: consulte a documentação do agente' : limpa(item);
      }
      return saida;
    }
    return valor;
  };
  return `${JSON.stringify(limpa(JSON.parse(texto)), null, 2)}\n`;
}

function copiarPastaSanitizada(origem, destino) {
  mkdirSync(destino, { recursive: true });
  for (const nome of readdirSync(origem)) {
    if (nome === 'node_modules' || nome === '__pycache__' || nome.endsWith('.pyc')) continue;
    const orig = join(origem, nome);
    const dest = join(destino, nome);
    const st = statSync(orig);
    if (st.isDirectory()) {
      copiarPastaSanitizada(orig, dest);
    } else if (/\.(js|mjs|cjs|json|html|css|svg|py|sh|md|yml|yaml|hcl)$/i.test(nome)) {
      const limpo = sanitizarTexto(readFileSync(orig, 'utf8'));
      writeFileSync(dest, limpo, 'utf8');
    } else {
      cpSync(orig, dest);
    }
  }
}

function verificarAusenciaDeTermosProibidos(pasta) {
  for (const nome of readdirSync(pasta)) {
    if (nome === 'node_modules') continue;
    const caminho = join(pasta, nome);
    const st = statSync(caminho);
    if (st.isDirectory()) {
      verificarAusenciaDeTermosProibidos(caminho);
    } else {
      const txt = readFileSync(caminho, 'utf8');
      for (const termo of TERMOS_PROIBIDOS) {
        if (txt.includes(termo)) {
          throw new Error(`Termo proibido '${termo}' encontrado em ${caminho}`);
        }
      }
      for (const padrao of PADROES_PROIBIDOS_PUBLICO) {
        if (padrao.test(txt)) {
          throw new Error(`Padrão proibido no pacote público (${padrao}) em ${caminho}`);
        }
      }
    }
  }
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

// 1. Harness UI
const origUi = join(RAIZ_REPO, 'apps', 'harness-ui');
if (!existsSync(origUi)) throw new Error(`Não encontrado: ${origUi}`);
mkdirSync(join(DIST, 'harness-ui'), { recursive: true });
writeFileSync(
  join(DIST, 'harness-ui', 'package.json'),
  JSON.stringify({ name: 'sdd-harness-ui-internal', type: 'module', private: true }, null, 2) + '\n',
  'utf8',
);
copiarPastaSanitizada(join(origUi, 'src'), join(DIST, 'harness-ui', 'src'));
copiarPastaSanitizada(join(origUi, 'public'), join(DIST, 'harness-ui', 'public'));

// 2. Painel de IA
const origPainel = join(RAIZ_REPO, 'apps', 'painel-ia');
if (!existsSync(origPainel)) throw new Error(`Não encontrado: ${origPainel}`);
mkdirSync(join(DIST, 'painel-ia'), { recursive: true });
writeFileSync(
  join(DIST, 'painel-ia', 'package.json'),
  JSON.stringify({ name: 'sdd-painel-ia-internal', type: 'module', private: true }, null, 2) + '\n',
  'utf8',
);
copiarPastaSanitizada(join(origPainel, 'src'), join(DIST, 'painel-ia', 'src'));
copiarPastaSanitizada(join(origPainel, 'public'), join(DIST, 'painel-ia', 'public'));

// 3. Scripts Python genéricos do núcleo do harness
const origPy = join(RAIZ_REPO, 'harness');
const destPy = join(DIST, 'python-harness');
mkdirSync(destPy, { recursive: true });
const scriptsNucleo = [
  'estado.py',
  'memoria.py',
  'ramo.py',
  'agente.py',
  'agentes.json',
  'infra.py',
  'novo_projeto.py',
  'sincronizar_agentes.py',
  'push_seguro.py',
  'branch_mergeado.py',
  'branch_defasado.py',
  'init.sh',
];
for (const arq of scriptsNucleo) {
  const p = join(origPy, arq);
  if (!existsSync(p)) continue;
  const texto = readFileSync(p, 'utf8');
  const saida = sanitizarTexto(arq === 'agentes.json' ? agentesGenerico(texto) : texto);
  writeFileSync(join(destPy, arq), saida, 'utf8');
}
if (existsSync(join(origPy, 'modelos'))) {
  copiarPastaSanitizada(join(origPy, 'modelos'), join(destPy, 'modelos'));
}

verificarAusenciaDeTermosProibidos(DIST);
verificarAusenciaDeTermosProibidos(join(PACOTE, 'bin'));
if (existsSync(join(PACOTE, 'src'))) verificarAusenciaDeTermosProibidos(join(PACOTE, 'src'));
process.stdout.write('dist/ gerado e verificado sem referências específicas.\n');
