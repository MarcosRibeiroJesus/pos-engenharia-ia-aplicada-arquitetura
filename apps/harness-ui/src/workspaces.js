import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const SEGMENTO_RE = /^[A-Za-z0-9_.-]{1,100}$/;

function segmentoValido(s) {
  return typeof s === 'string' && SEGMENTO_RE.test(s) && s !== '.' && s !== '..';
}

function execGitPadrao(cmd, args, opts = {}) {
  // `shell: false` depois do spread: nenhuma opção de quem chama liga o shell (T081, RNF-107).
  return execFileAsync(cmd, args, { timeout: 120_000, windowsHide: true, ...opts, shell: false });
}

const TEMPLATE_AGENTS_MD = `# AGENTS.md: manual de operação para qualquer agente de código

Vale igualmente para Claude Code, Google Antigravity e GitHub Copilot. A continuidade do trabalho fica versionada nos arquivos do repositório.

## 1. Fluxo SDD (Spec-Driven Development)
especificar → esclarecer → planejar → tarefas → analisar → implementar → verificar → publicar

- Todo artefato SDD vive em \`specs/<chave>/\` (\`spec.md\`, \`plan.md\`, \`tasks.md\`, \`analise.md\`).
- Antes de escrever código de produção, garanta spec, plano, tarefas e análise aprovados.
- Na implementação: uma tarefa de \`tasks.md\` por vez, teste vermelho antes do código (TDD) e commit ao ficar verde.

## 2. Regras inegociáveis
- Escopo, orçamento, aprovações de plano, merge e segredos pertencem ao dono do projeto: nunca suponha respostas.
- Segredos, credenciais e links privados de sessão nunca entram no repositório.
- Registre o avanço em \`harness/progresso.md\` ao encerrar cada sessão.
`;

const TEMPLATE_CONSTITUTION = `# Constituição do Repositório (SDD)

1. **Artigo I — Especificação antes do código:** mudanças de funcionalidade partem de \`spec.md\` → \`plan.md\` → \`tasks.md\`.
2. **Artigo II — Testes primeiro (TDD):** escreva o teste falhando (vermelho), implemente o mínimo para passar (verde) e refatore.
3. **Artigo IV — Segurança por padrão:** menor privilégio, validação de entradas e zero segredos versionados.
4. **Artigo V — Custo consciente:** evite recursos ociosos e documente estimativas de custo antes do deploy.
5. **Artigo VII — Privacidade:** use apenas dados sintéticos em testes e exemplos.
`;

const TEMPLATE_SPEC = `# Spec: {titulo}

- **Projeto:** \`{chave}\`
- **Status:** rascunho

## Problema e objetivo
Descreva o problema real e o resultado mensurável esperado.

## Requisitos funcionais
- **RF-001:** ...

## Requisitos não funcionais
- **RNF-001:** ...
`;

const TEMPLATE_PLAN = `# Plano: {titulo}

- **Spec:** \`specs/{chave}/spec.md\`

## Arquitetura e decisões
Descreva os componentes, contratos e trade-offs.

## Estratégia de testes
Liste os testes unitários e de integração exigidos antes da implementação.
`;

const TEMPLATE_TASKS = `# Tarefas: {titulo}

- [ ] T001 Escrever os primeiros testes vermelhos cobrindo RF-001
- [ ] T002 Implementar a solução mínima até os testes ficarem verdes
`;

const ESTADO_INICIAL = {
  versao: 1,
  fases: ['especificar', 'esclarecer', 'planejar', 'tarefas', 'analisar', 'implementar', 'verificar', 'publicar', 'concluido'],
  projetos: [],
};

const AGENTES_INICIAL = {
  agentes: {
    'claude-code': { nome: 'Claude Code', modelos: { maximo: 'claude-opus', equilibrado: 'claude-sonnet', rapido: 'claude-haiku' } },
    antigravity: { nome: 'Google Antigravity', modelos: { maximo: 'gemini-pro', equilibrado: 'gemini-flash', rapido: 'gemini-flash-lite' } },
    copilot: { nome: 'GitHub Copilot', modelos: { maximo: 'gpt-5', equilibrado: 'gpt-4.1', rapido: 'gpt-4o-mini' } },
  },
  tarefas: {
    arquitetura: 'maximo',
    codigo: 'maximo',
    seguranca: 'maximo',
    'analise-sdd': 'maximo',
    especificacao: 'equilibrado',
    pesquisa: 'equilibrado',
    teste: 'equilibrado',
    post: 'equilibrado',
    mecanica: 'rapido',
  },
};

export function inicializarSddNoRepositorio(destino) {
  const dir = resolve(destino);
  mkdirSync(dir, { recursive: true });

  const arquivos = [
    ['AGENTS.md', TEMPLATE_AGENTS_MD],
    ['.specify/memory/constitution.md', TEMPLATE_CONSTITUTION],
    ['.specify/templates/spec-template.md', TEMPLATE_SPEC],
    ['.specify/templates/plan-template.md', TEMPLATE_PLAN],
    ['.specify/templates/tasks-template.md', TEMPLATE_TASKS],
    ['harness/estado.json', `${JSON.stringify(ESTADO_INICIAL, null, 2)}\n`],
    ['harness/agentes.json', `${JSON.stringify(AGENTES_INICIAL, null, 2)}\n`],
    ['harness/especialistas.json', `${JSON.stringify({ versao: 1, comum: { skills: [], disallowedTools: [] }, especialistas: {} }, null, 2)}\n`],
    ['harness/progresso.md', '# Progresso das sessões\n\n'],
  ];

  const criados = [];
  for (const [rel, conteudo] of arquivos) {
    const alvo = join(dir, rel);
    mkdirSync(resolve(alvo, '..'), { recursive: true });
    try {
      writeFileSync(alvo, conteudo, { encoding: 'utf8', flag: 'wx' }); // cria ou falha: nunca sobrescreve
      criados.push(rel);
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
    }
  }
  return criados;
}

export class GerenciadorWorkspaces {
  constructor({
    homeDir = process.env.SDD_HARNESS_HOME || join(homedir(), '.sdd-harness'),
    execFileFn = execGitPadrao,
  } = {}) {
    this.homeDir = resolve(homeDir);
    this.workspacesDir = join(this.homeDir, 'workspaces');
    this.configPath = join(this.homeDir, 'config.json');
    this.execFileFn = execFileFn;
  }

  lerConfig() {
    if (!existsSync(this.configPath)) {
      return { versao: 1, ativoId: null, repositorios: [] };
    }
    try {
      const lido = JSON.parse(readFileSync(this.configPath, 'utf8'));
      return {
        versao: 1,
        ativoId: lido?.ativoId || null,
        repositorios: Array.isArray(lido?.repositorios) ? lido.repositorios : [],
      };
    } catch {
      return { versao: 1, ativoId: null, repositorios: [] };
    }
  }

  gravarConfig(cfg) {
    mkdirSync(this.homeDir, { recursive: true, mode: 0o700 });
    writeFileSync(this.configPath, `${JSON.stringify(cfg, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  enriquecer(r) {
    const existeLocal = existsSync(r.caminhoLocal);
    const estadoPath = join(r.caminhoLocal, 'harness', 'estado.json');
    let projetosSdd = 0;
    const temSdd = existeLocal && existsSync(estadoPath);
    if (temSdd) {
      try {
        const est = JSON.parse(readFileSync(estadoPath, 'utf8'));
        projetosSdd = Array.isArray(est.projetos) ? est.projetos.length : 0;
      } catch { /* ignore */ }
    }
    return { ...r, existeLocal, temSdd, projetosSdd };
  }

  listar() {
    const cfg = this.lerConfig();
    const repositorios = cfg.repositorios.map((r) => this.enriquecer(r));
    const ativo = repositorios.find((r) => r.id === cfg.ativoId) || repositorios[0] || null;
    const ativoId = ativo ? ativo.id : null;
    return { ativoId, ativo, repositorios };
  }

  caminhosAutorizados() {
    return this.lerConfig().repositorios
      .map((r) => r.caminhoLocal)
      .filter((p) => typeof p === 'string' && p.length > 0);
  }

  async incluirRepositorios(lista, { token = '', inicializarSdd = false } = {}) {
    if (!Array.isArray(lista) || lista.length === 0) {
      throw new Error('Selecione ao menos um repositório para incluir no harness');
    }
    const cfg = this.lerConfig();
    const agora = new Date().toISOString();

    for (const item of lista) {
      const owner = String(item?.owner || '').trim();
      const repo = String(item?.repo || '').trim();
      if (!segmentoValido(owner) || !segmentoValido(repo)) {
        throw new Error(`Nome de repositório inválido: ${owner}/${repo}`);
      }

      const id = `${owner}/${repo}`;
      const destino = join(this.workspacesDir, owner, repo);
      mkdirSync(join(this.workspacesDir, owner), { recursive: true });

      if (!existsSync(join(destino, '.git'))) {
        const urlLimpa = `https://github.com/${owner}/${repo}.git`;
        const args = [];
        if (token) {
          const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
          args.push('-c', `http.https://github.com/.extraheader=Authorization: Basic ${basic}`);
        }
        args.push('clone', '--', urlLimpa, destino);
        await this.execFileFn('git', args);
      }

      if (inicializarSdd) {
        inicializarSddNoRepositorio(destino);
      }

      const existente = cfg.repositorios.find((r) => r.id === id);
      const registro = {
        id,
        nomeCompleto: id,
        owner,
        repo,
        origem: 'github',
        privado: Boolean(item.privado),
        descricao: String(item.descricao || ''),
        caminhoLocal: destino,
        adicionadoEm: existente?.adicionadoEm || agora,
        ultimoAcessoEm: agora,
      };
      if (existente) Object.assign(existente, registro);
      else cfg.repositorios.push(registro);

      if (!cfg.ativoId) cfg.ativoId = id;
    }

    this.gravarConfig(cfg);
    return this.listar();
  }

  incluirPastaLocal({ caminho, nome = '', inicializarSdd = false } = {}) {
    const dir = resolve(String(caminho || '').trim());
    if (!caminho || !existsSync(dir)) {
      throw new Error('Caminho local inexistente ou inválido');
    }
    const base = segmentoValido(nome) ? nome : basename(dir).replace(/[^A-Za-z0-9_.-]/g, '-');
    const id = `local/${base || 'repo'}`;
    if (inicializarSdd) {
      inicializarSddNoRepositorio(dir);
    }
    const cfg = this.lerConfig();
    const agora = new Date().toISOString();
    const existente = cfg.repositorios.find((r) => r.id === id || r.caminhoLocal === dir);
    const registro = {
      id: existente?.id || id,
      nomeCompleto: existente?.nomeCompleto || id,
      owner: 'local',
      repo: base || 'repo',
      origem: 'local',
      privado: true,
      descricao: dir,
      caminhoLocal: dir,
      adicionadoEm: existente?.adicionadoEm || agora,
      ultimoAcessoEm: agora,
    };
    if (existente) Object.assign(existente, registro);
    else cfg.repositorios.push(registro);
    cfg.ativoId = registro.id;
    this.gravarConfig(cfg);
    return this.listar();
  }

  ativar(id) {
    const cfg = this.lerConfig();
    const alvo = cfg.repositorios.find((r) => r.id === id);
    if (!alvo) throw new Error(`Repositório não encontrado na lista autorizada: ${id}`);
    cfg.ativoId = alvo.id;
    alvo.ultimoAcessoEm = new Date().toISOString();
    this.gravarConfig(cfg);
    return this.listar();
  }

  bootstrap(id) {
    const cfg = this.lerConfig();
    const alvo = cfg.repositorios.find((r) => r.id === id);
    if (!alvo) throw new Error(`Repositório não encontrado: ${id}`);
    inicializarSddNoRepositorio(alvo.caminhoLocal);
    return this.listar();
  }

  remover(id) {
    const cfg = this.lerConfig();
    const antes = cfg.repositorios.length;
    cfg.repositorios = cfg.repositorios.filter((r) => r.id !== id);
    if (cfg.repositorios.length === antes) return false;
    if (cfg.ativoId === id) {
      cfg.ativoId = cfg.repositorios[0]?.id || null;
    }
    this.gravarConfig(cfg);
    return true;
  }
}
