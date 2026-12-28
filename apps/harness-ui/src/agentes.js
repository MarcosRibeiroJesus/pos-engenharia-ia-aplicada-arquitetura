import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Catálogo dos agentes que o harness sabe abrir. Cada agente oferece formas de conexão
// que o próprio usuário escolhe no primeiro acesso: login pelo navegador (no terminal do
// próprio agente), token de longa duração ou chave de API. Nenhuma forma depende de
// conta ou plano específico: o pacote público não traz referência a conta de ninguém.
//
// `verificado: false` marca o que ainda não foi confirmado na documentação oficial do agente;
// a interface mostra o aviso antes de o usuário usar essa forma.
export const CATALOGO_AGENTES = Object.freeze([
  {
    id: 'claude-code',
    nome: 'Claude Code',
    metodos: [
      {
        id: 'login-navegador',
        rotulo: 'Entrar com a conta pelo navegador',
        tipo: 'terminal',
        verificado: false,
        instrucao: 'Abra o terminal de login e siga o fluxo de entrada do Claude Code no navegador. Confirme o procedimento na documentação oficial do Claude Code.',
        login: { args: [] },
      },
      {
        id: 'token-oauth',
        rotulo: 'Gerar token de longa duração (claude setup-token)',
        tipo: 'terminal-e-chave',
        variavel: 'CLAUDE_CODE_OAUTH_TOKEN',
        instrucao: 'Abra o terminal de login, siga o fluxo no navegador, copie o token que aparecer no terminal e cole aqui.',
        login: { args: ['setup-token'] },
      },
      {
        id: 'chave-api',
        rotulo: 'Chave de API da Anthropic',
        tipo: 'chave',
        variavel: 'ANTHROPIC_API_KEY',
        instrucao: 'Cole uma chave de API criada no console da Anthropic. Ela fica só neste computador, com permissão restrita.',
      },
    ],
  },
  {
    id: 'antigravity',
    nome: 'Antigravity',
    metodos: [
      {
        id: 'login-navegador',
        rotulo: 'Entrar com a conta Google (navegador)',
        tipo: 'terminal',
        instrucao: 'Abra o terminal de login: o Antigravity pede a entrada Google (conta pessoal ou projeto Google Cloud).',
        login: { args: [] },
      },
      {
        id: 'chave-api',
        rotulo: 'Chave de API do Google (Gemini)',
        tipo: 'chave',
        variavel: 'GEMINI_API_KEY',
        // Fonte: documentação oficial de instalação do Antigravity CLI. Sem a linha abaixo,
        // a variável sozinha não basta: o CLI continua pedindo login.
        configuracao: { arquivo: '~/.gemini/antigravity-cli/settings.json', chave: 'modelProvider', valor: 'gemini' },
        instrucao: 'Cole a chave. Depois, em ~/.gemini/antigravity-cli/settings.json, defina "modelProvider": "gemini". Atenção: com essa linha e sem a chave, o CLI encerra ao abrir.',
      },
    ],
  },
  {
    id: 'copilot',
    nome: 'GitHub Copilot',
    metodos: [
      {
        id: 'login-navegador',
        rotulo: 'Entrar com a conta GitHub pelo navegador (copilot login)',
        tipo: 'terminal',
        instrucao: 'Abra o terminal de login do Copilot CLI e conclua o login no navegador. A conta precisa ter acesso ao Copilot.',
        login: { comando: 'copilot', args: ['login'] },
      },
      {
        id: 'token',
        rotulo: 'Token de acesso pessoal (fine-grained)',
        tipo: 'chave',
        variavel: 'COPILOT_GITHUB_TOKEN',
        // Ordem de busca do Copilot CLI na documentação oficial: COPILOT_GITHUB_TOKEN, GH_TOKEN, GITHUB_TOKEN.
        // Variável definida sobrepõe o login salvo; tokens clássicos não são aceitos.
        instrucao: 'Cole um token fine-grained com permissão de Copilot. Tokens clássicos não são aceitos. Uma variável GH_TOKEN ou GITHUB_TOKEN de outro programa pode sobrepor o login salvo.',
      },
    ],
  },
  {
    id: 'codex',
    nome: 'Codex',
    metodos: [
      {
        id: 'login-navegador',
        rotulo: 'Entrar com a conta pelo navegador (codex login)',
        tipo: 'terminal',
        // Não confirmado em documentação oficial da OpenAI neste catálogo; a T011 confirma os comandos.
        verificado: false,
        instrucao: 'Abra o terminal de login do Codex CLI e conclua a entrada no navegador. A sessão fica no próprio CLI; o harness não guarda segredo do Codex.',
        login: { comando: 'codex', args: ['login'] },
      },
    ],
  },
]);

const ID_AGENTE_RE = /^[a-z0-9-]{2,40}$/;
const ID_METODO_RE = /^[a-z0-9-]{2,40}$/;
const CHAVE_MIN = 8;
const CHAVE_MAX = 500;

function metodoDoCatalogo(catalogo, agenteId, metodoId) {
  const agente = catalogo.find((a) => a.id === agenteId);
  if (!agente) throw new Error(`agente desconhecido: ${agenteId}`);
  const metodo = agente.metodos.find((m) => m.id === metodoId);
  if (!metodo) throw new Error(`forma de conexão desconhecida para ${agente.nome}: ${metodoId}`);
  return { agente, metodo };
}

export class GerenciadorAgentes {
  constructor({
    homeDir = process.env.SDD_HARNESS_HOME || join(homedir(), '.sdd-harness'),
    catalogo = CATALOGO_AGENTES,
  } = {}) {
    this.homeDir = resolve(homeDir);
    this.caminho = join(this.homeDir, 'agentes.json');
    this.catalogo = catalogo;
  }

  lerArmazenamento() {
    if (!existsSync(this.caminho)) return { selecionados: [], conexoes: {} };
    try {
      const dados = JSON.parse(readFileSync(this.caminho, 'utf8')) || {};
      return {
        selecionados: Array.isArray(dados.selecionados) ? dados.selecionados : [],
        conexoes: dados.conexoes && typeof dados.conexoes === 'object' ? dados.conexoes : {},
      };
    } catch {
      return { selecionados: [], conexoes: {} };
    }
  }

  gravarArmazenamento(dados) {
    mkdirSync(this.homeDir, { recursive: true, mode: 0o700 });
    writeFileSync(this.caminho, `${JSON.stringify(dados, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  // Estado para a interface: nunca inclui a chave nem o token.
  estadoPublico(dados = this.lerArmazenamento()) {
    return {
      configurado: dados.selecionados.length > 0,
      selecionados: [...dados.selecionados],
      agentes: this.catalogo.map((a) => {
        const conexao = dados.conexoes[a.id];
        return {
          id: a.id,
          nome: a.nome,
          selecionado: dados.selecionados.includes(a.id),
          conexao: conexao
            ? { metodo: conexao.metodo, configuradoEm: conexao.configuradoEm || null }
            : null,
          metodos: a.metodos.map((m) => ({
            id: m.id,
            rotulo: m.rotulo,
            tipo: m.tipo,
            instrucao: m.instrucao,
            verificado: m.verificado !== false,
            temLogin: Boolean(m.login),
            configuracao: m.configuracao ? { ...m.configuracao } : null,
          })),
        };
      }),
    };
  }

  definirSelecao(ids) {
    if (!Array.isArray(ids)) throw new Error('lista de agentes inválida');
    const unicos = [...new Set(ids.map(String))];
    for (const id of unicos) {
      if (!ID_AGENTE_RE.test(id) || !this.catalogo.some((a) => a.id === id)) {
        throw new Error(`agente desconhecido: ${id}`);
      }
    }
    const dados = this.lerArmazenamento();
    dados.selecionados = unicos;
    this.gravarArmazenamento(dados);
    return this.estadoPublico(dados);
  }

  conectar({ agente, metodo, chave = '' } = {}) {
    if (!ID_AGENTE_RE.test(String(agente))) throw new Error('agente inválido');
    if (!ID_METODO_RE.test(String(metodo))) throw new Error('forma de conexão inválida');
    const { agente: doCatalogo, metodo: definicao } = metodoDoCatalogo(this.catalogo, agente, metodo);

    const dados = this.lerArmazenamento();
    const registro = { metodo, configuradoEm: new Date().toISOString() };

    if (definicao.tipo === 'chave' || definicao.tipo === 'terminal-e-chave') {
      const valor = String(chave || '').trim();
      if (valor.length < CHAVE_MIN || valor.length > CHAVE_MAX || /\s/.test(valor)) {
        throw new Error('a chave precisa ter de 8 a 500 caracteres e não pode conter espaços');
      }
      registro.chave = valor;
    }
    // Forma só de terminal (login pelo navegador) não guarda segredo: a sessão fica no próprio agente.
    dados.conexoes[doCatalogo.id] = registro; // a chave vem do catálogo, não da requisição
    this.gravarArmazenamento(dados);
    return this.estadoPublico(dados);
  }

  desconectar(agente) {
    if (!ID_AGENTE_RE.test(String(agente))) throw new Error('agente inválido');
    const dados = this.lerArmazenamento();
    delete dados.conexoes[agente];
    this.gravarArmazenamento(dados);
    return this.estadoPublico(dados);
  }

  // Variáveis de ambiente que o terminal do agente recebe ao abrir (só formas com chave).
  ambientePara(agenteId) {
    const dados = this.lerArmazenamento();
    const conexao = dados.conexoes[agenteId];
    if (!conexao || !conexao.chave) return {};
    const agente = this.catalogo.find((a) => a.id === agenteId);
    const metodo = agente?.metodos.find((m) => m.id === conexao.metodo);
    if (!metodo?.variavel) return {};
    return { [metodo.variavel]: conexao.chave };
  }

  // Comando de login da forma escolhida. Sempre vem do catálogo, nunca do pedido do navegador.
  execucaoLogin(agente, metodo) {
    const { metodo: definicao } = metodoDoCatalogo(this.catalogo, agente, metodo);
    if (!definicao.login) throw new Error('esta forma de conexão não tem login pelo terminal');
    return { comando: definicao.login.comando || null, args: [...definicao.login.args] };
  }
}
