import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFile, readdir, rename as renameReal } from 'node:fs/promises';
import { promises as fsReal } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validar, validarConfig, validarTarefa, validarLinhaAuditoria, validarArquivo,
  validarPropostas, parseCabecalho, validarFato, parseHandoff, chavesDuplicadas,
  carregarEsquema, NOMES_ESQUEMAS,
} from '../src/harness-store/contrato.js';
import { escreverAtomico, ErroEscrita } from '../src/harness-store/atomico.js';
import { adquirirLock, ErroLock } from '../src/harness-store/lock.js';
import { criarStore } from '../src/harness-store/index.js';
import { versao as versaoConfig } from './fixtures/store-versao.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const DIR_ESQUEMAS = join(AQUI, '..', 'src', 'harness-store', 'esquemas');
const DATA = '2026-12-12T10:00:00Z';
const COMMIT = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';
const HASH = 'a'.repeat(64);

function configValida(extra = {}) {
  return {
    versao: 1,
    agentes: ['claude-code', 'codex', 'copilot'],
    fallback: ['codex', 'copilot', 'claude-code'],
    papeis: {
      principal: { agente: 'claude-code', modelo: 'opus' },
      execucao: [{ agente: 'codex', modelo: 'gpt-5', tipos: ['codigo'] }, { agente: 'copilot', modelo: 'gpt-5-mini' }],
    },
    testes_padrao: ['npm test'],
    segredos: [{ nome: 'GITHUB_TOKEN', onde: 'env:GITHUB_TOKEN' }],
    ...extra,
  };
}

function tarefaValida(extra = {}) {
  return {
    id: 'T-001',
    titulo: 'Criar endpoint',
    descricao: 'Criar o endpoint de saúde.',
    tipo: 'codigo',
    requisito: 'RF-001',
    criterios: [{ id: 'C1', texto: 'GET /saude devolve 200' }],
    testes: ['npm test'],
    responsavel: { agente: 'codex', modelo: 'gpt-5' },
    status: 'pendente',
    historico: [{ de: null, para: 'pendente', por: 'harness', data: DATA, motivo: 'criada' }],
    ...extra,
  };
}

const VALIDACAO = {
  commit: COMMIT,
  testes: [{ comando: 'npm test', codigo: 0, resumo: '10 pass' }],
  criterios: [{ id: 'C1', atendido: true, evidencia: 'teste saude.test.js' }],
  validador: { agente: 'claude-code', modelo: 'opus' },
  data: DATA,
};

const regras = (desvios) => desvios.map((d) => `${d.campo}:${d.regra}`);

describe('esquema', () => {
  test('todos os esquemas são JSON válidos, com $id igual ao nome do arquivo, e estão registrados', () => {
    const arquivos = readdirSync(DIR_ESQUEMAS).filter((f) => f.endsWith('.json')).sort();
    assert.deepEqual([...NOMES_ESQUEMAS].sort(), arquivos.map((f) => f.replace(/\.json$/, '')));
    for (const f of arquivos) {
      const e = JSON.parse(readFileSync(join(DIR_ESQUEMAS, f), 'utf8'));
      assert.equal(e.$id, f);
      assert.equal(carregarEsquema(f.replace(/\.json$/, '')).$id, f);
    }
  });

  describe('config (RF-123)', () => {
    test('config válida passa e aceita testes_permitidos', () => {
      assert.deepEqual(validarConfig(configValida()), []);
      assert.deepEqual(validarConfig(configValida({ testes_permitidos: ['npm run lint'] })), []);
    });

    test('config sem principal é recusada', () => {
      const c = configValida();
      delete c.papeis.principal;
      const d = validarConfig(c);
      assert.ok(d.length > 0);
      assert.deepEqual(d[0], { arquivo: 'config.json', campo: 'papeis.principal', regra: 'obrigatorio' });
    });

    test('config com dois principais (lista) é recusada', () => {
      const c = configValida();
      c.papeis.principal = [{ agente: 'claude-code', modelo: 'opus' }, { agente: 'claude-code', modelo: 'sonnet' }];
      assert.ok(regras(validarConfig(c)).includes('papeis.principal:tipo:object'));
    });

    test('config com dois principais (chave repetida no texto) é recusada', () => {
      const texto = JSON.stringify(configValida()).replace(
        '"principal":{"agente":"claude-code","modelo":"opus"}',
        '"principal":{"agente":"claude-code","modelo":"opus"},"principal":{"agente":"claude-code","modelo":"sonnet"}',
      );
      assert.ok(texto.includes('"principal":{"agente":"claude-code","modelo":"sonnet"}'));
      const d = validarArquivo('config.json', texto);
      assert.deepEqual(d, [{ arquivo: 'config.json', campo: 'papeis.principal', regra: 'chave_duplicada' }]);
    });

    test('principal que não é Claude Code é recusado (D-087)', () => {
      const c = configValida();
      c.papeis.principal = { agente: 'codex', modelo: 'gpt-5' };
      assert.ok(regras(validarConfig(c)).includes('papeis.principal.agente:const:"claude-code"'));
    });

    test('fallback precisa ser permutação de agentes e execução usa só agentes declarados', () => {
      assert.ok(regras(validarConfig(configValida({ fallback: ['codex'] }))).includes('fallback:permutacao_de_agentes'));
      const c = configValida();
      c.papeis.execucao.push({ agente: 'antigravity', modelo: 'gemini' });
      assert.ok(regras(validarConfig(c)).includes('papeis.execucao[2].agente:agente_nao_declarado'));
    });

    test('segredo com valor em vez de local é recusado', () => {
      const d = validarConfig(configValida({ segredos: [{ nome: 'X', onde: 'sk-ant-abc' }] }));
      assert.equal(d[0].campo, 'segredos[0].onde');
      assert.match(d[0].regra, /^padrao:/);
    });

    test('campo desconhecido vira desvio', () => {
      assert.ok(regras(validarConfig(configValida({ token: 'x' }))).includes('token:nao_permitido'));
    });
  });

  describe('arquivos do contrato (RF-108)', () => {
    test('arquivo fora do contrato gera desvio { arquivo, campo, regra }', () => {
      assert.deepEqual(validarArquivo('notas/solto.txt', 'oi'), [
        { arquivo: 'notas/solto.txt', campo: '', regra: 'fora_do_contrato' },
      ]);
      assert.deepEqual(validarArquivo('tasks/qualquer.json', '{}'), [
        { arquivo: 'tasks/qualquer.json', campo: '', regra: 'fora_do_contrato' },
      ]);
    });

    test('caminho com .. ou absoluto é fora do contrato', () => {
      assert.equal(validarArquivo('../config.json', '{}')[0].regra, 'fora_do_contrato');
      assert.equal(validarArquivo('/etc/passwd', '')[0].regra, 'fora_do_contrato');
    });

    test('JSON inválido vira desvio json_invalido', () => {
      assert.deepEqual(validarArquivo('plan/revisao.json', '{ruim'), [
        { arquivo: 'plan/revisao.json', campo: '', regra: 'json_invalido' },
      ]);
    });

    test('arquivos de texto livre e derivados são do contrato', () => {
      for (const p of ['plan/spec.md', 'plan/plan.md', 'plan/grill.md', 'memory/INDEX.md', 'tasks/INDEX.md', '.gitignore']) {
        assert.deepEqual(validarArquivo(p, 'qualquer'), [], p);
      }
    });

    test('tarefa com id diferente do nome do arquivo é desvio', () => {
      const d = validarArquivo('tasks/T-002.json', JSON.stringify(tarefaValida()));
      assert.deepEqual(d, [{ arquivo: 'tasks/T-002.json', campo: 'id', regra: 'igual_ao_nome_do_arquivo' }]);
    });

    test('revisão e aprovação válidas passam; aprovação de outro autor não', () => {
      const revisao = { data: DATA, revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r', ok: true, observacao: '' }] };
      assert.deepEqual(validarArquivo('plan/revisao.json', JSON.stringify(revisao)), []);
      const aprov = { aprovadoPor: 'usuario', data: DATA, hashSpec: HASH, hashPlano: HASH, revisao: 'falhou', etapas_puladas: [{ etapa: 'grill', data: DATA }] };
      assert.deepEqual(validarArquivo('plan/aprovacao.json', JSON.stringify(aprov)), []);
      const d = validarArquivo('plan/aprovacao.json', JSON.stringify({ ...aprov, aprovadoPor: 'codex' }));
      assert.deepEqual(regras(d), ['aprovadoPor:const:"usuario"']);
    });
  });

  describe('fato de memória (RNF-108)', () => {
    const fato = (cab) => `${cab}\n\nTexto do fato.\n`;
    const CAB_OK = 'titulo: Usar Node 22\ntipo: decisao\nfonte: usuario no chat\ndata: 2026-12-12\nautor: usuario\ncerteza: confirmado\nstatus: ativo';

    test('parser do cabeçalho chave: valor separa campos e corpo', () => {
      const r = parseCabecalho(fato(CAB_OK));
      assert.equal(r.campos.titulo, 'Usar Node 22');
      assert.equal(r.campos.status, 'ativo');
      assert.equal(r.corpo, 'Texto do fato.\n');
      assert.deepEqual(r.desvios, []);
    });

    test('linha sem chave: valor no cabeçalho e chave repetida viram desvio', () => {
      const r = parseCabecalho('titulo: a\nisso não é campo\ntitulo: b\n\ncorpo');
      assert.deepEqual(r.desvios.map((d) => d.regra), ['linha_de_cabecalho_invalida', 'chave_duplicada']);
    });

    test('fato válido passa', () => {
      assert.deepEqual(validarFato(fato(CAB_OK), { slug: 'usar-node-22' }), []);
      assert.deepEqual(validarArquivo('memory/usar-node-22.md', fato(CAB_OK)), []);
    });

    test('fato sem fonte ou sem data é recusado', () => {
      const semFonte = CAB_OK.replace('fonte: usuario no chat\n', '');
      const semData = CAB_OK.replace('data: 2026-12-12\n', '');
      assert.deepEqual(validarFato(fato(semFonte), { slug: 'abc' }), [{ arquivo: 'memory/abc.md', campo: 'fonte', regra: 'obrigatorio' }]);
      assert.deepEqual(validarFato(fato(semData), { slug: 'abc' }), [{ arquivo: 'memory/abc.md', campo: 'data', regra: 'obrigatorio' }]);
      assert.deepEqual(regras(validarFato(fato(CAB_OK.replace('2026-12-12', 'ontem')), { slug: 'abc' })), ['data:formato:data-iso']);
    });

    test('slug fora do padrão é fora do contrato', () => {
      assert.equal(validarArquivo('memory/AB.md', fato(CAB_OK))[0].regra, 'fora_do_contrato');
    });
  });

  describe('handoff', () => {
    const SECOES = ['Projeto e branch', 'Tarefa', 'De', 'Para', 'Motivo', 'Feito e testado', 'Falta', 'Arquivos tocados',
      'Comandos de teste e último resultado', 'Decisões aplicadas', 'Perguntas abertas', 'Data'];
    const handoff = (secoes, motivo = 'cota_esgotada') => `# Handoff\n\n${secoes
      .map((s) => `## ${s}\n${s === 'Motivo' ? motivo : 'x'}\n`).join('\n')}`;

    test('handoff completo e na ordem passa', () => {
      const r = parseHandoff(handoff(SECOES));
      assert.deepEqual(r.desvios, []);
      assert.equal(r.secoes.Motivo, 'cota_esgotada');
      assert.deepEqual(validarArquivo('handoff.md', handoff(SECOES)), []);
    });

    test('seção faltando, fora de ordem, motivo inválido e mais de 200 linhas viram desvio', () => {
      assert.deepEqual(regras(parseHandoff(handoff(SECOES.filter((s) => s !== 'Falta'))).desvios), ['Falta:secao_obrigatoria']);
      const trocada = [...SECOES];
      [trocada[0], trocada[1]] = [trocada[1], trocada[0]];
      assert.ok(regras(parseHandoff(handoff(trocada)).desvios).includes('Projeto e branch:ordem_das_secoes'));
      assert.deepEqual(regras(parseHandoff(handoff(SECOES, 'cansei')).desvios), ['Motivo:enum']);
      const longo = handoff(SECOES) + '\nlinha'.repeat(200);
      assert.ok(regras(parseHandoff(longo).desvios).includes(':max_200_linhas'));
    });
  });

  describe('auditoria/trocas.jsonl', () => {
    const integracao = {
      id: 'i-1', tipo: 'integracao', data: DATA, tarefa: 'T-001', branch: 'harness/T-001', passo: 'push',
      origem: 'automatico', commit: COMMIT, resultado: 'ok',
    };
    const perfil = { id: 'p-1', tipo: 'perfil_amplo', data: DATA, projeto: 'meu-app', habilitadoPor: 'usuario', acao: 'habilitar' };

    test('linhas válidas de integracao e perfil_amplo passam (RF-129, RF-130)', () => {
      assert.deepEqual(validarLinhaAuditoria(integracao), []);
      assert.deepEqual(validarLinhaAuditoria({ ...integracao, passo: 'pr', resultado: 'falhou', retentavel: true, erro: 'gh: 502' }), []);
      assert.deepEqual(validarLinhaAuditoria({ ...integracao, passo: 'pr', urlPr: 'https://github.com/o/r/pull/1' }), []);
      assert.deepEqual(validarLinhaAuditoria(perfil), []);
    });

    test('integracao sem branch ou sem resultado é recusada', () => {
      const semBranch = { ...integracao }; delete semBranch.branch;
      const semResultado = { ...integracao }; delete semResultado.resultado;
      assert.deepEqual(regras(validarLinhaAuditoria(semBranch)), ['branch:obrigatorio']);
      assert.deepEqual(regras(validarLinhaAuditoria(semResultado)), ['resultado:obrigatorio']);
      assert.ok(regras(validarLinhaAuditoria({ ...integracao, branch: 'main' })).some((r) => r.startsWith('branch:padrao:')));
    });

    test('os seis tipos de evento são aceitos e tipo desconhecido é recusado', () => {
      const linhas = [
        { id: 't-1', tipo: 'troca', data: DATA, tarefa: 'T-001', de: { agente: 'codex', modelo: 'gpt-5' }, para: null, motivo: 'cota_esgotada', categoria_detectada: 'cota', versao_cli: '1.0.0', passos_concluidos: ['handoff'], resultado: 'parado' },
        { id: 't-2', tipo: 'troca', data: DATA, tarefa: 'T-001', de: { agente: 'codex', modelo: 'gpt-5' }, para: { agente: 'copilot', modelo: 'gpt-5-mini' }, motivo: 'cota_esgotada', categoria_detectada: 'cota', versao_cli: null, passos_concluidos: [] },
        { id: 'c-1', tipo: 'conclusao_invalida', data: DATA, tarefa: 'T-001', motivo: 'sem_validacao' },
        { id: 'l-1', tipo: 'lock_tomado', data: DATA, anterior: { pid: 999, dono: 'harness-ui', criadoEm: DATA }, dono: 'harness-ui' },
        { id: 'e-1', tipo: 'edicao_fora_da_api', data: DATA, arquivo: 'tasks/T-001.json', detectadoPor: 'leitura' },
        perfil,
        integracao,
      ];
      for (const l of linhas) assert.deepEqual(validarLinhaAuditoria(l), [], l.id);
      assert.deepEqual(regras(validarLinhaAuditoria({ id: 'x', tipo: 'apagar', data: DATA })), ['tipo:enum']);
      assert.ok(regras(validarLinhaAuditoria({ ...perfil, extra: 1 })).includes('extra:nao_permitido'));
    });

    test('validarArquivo localiza o desvio pela linha do jsonl', () => {
      const semBranch = { ...integracao }; delete semBranch.branch;
      const texto = `${JSON.stringify(perfil)}\n${JSON.stringify(semBranch)}\n{quebrada\n`;
      assert.deepEqual(validarArquivo('auditoria/trocas.jsonl', texto), [
        { arquivo: 'auditoria/trocas.jsonl', campo: 'linha 2.branch', regra: 'obrigatorio' },
        { arquivo: 'auditoria/trocas.jsonl', campo: 'linha 3', regra: 'json_invalido' },
      ]);
    });
  });

  describe('tasks/<id>.json', () => {
    test('tarefa válida passa', () => {
      assert.deepEqual(validarTarefa(tarefaValida()), []);
      assert.deepEqual(validarArquivo('tasks/T-001.json', JSON.stringify(tarefaValida())), []);
    });

    test('concluida exige validacao e bloqueada exige bloqueio', () => {
      assert.deepEqual(regras(validarTarefa(tarefaValida({ status: 'concluida' }))), ['validacao:obrigatorio']);
      assert.deepEqual(regras(validarTarefa(tarefaValida({ status: 'bloqueada' }))), ['bloqueio:obrigatorio']);
    });

    test('critérios vazios, id fora do padrão e status desconhecido são recusados', () => {
      assert.deepEqual(regras(validarTarefa(tarefaValida({ criterios: [] }))), ['criterios:min_itens:1']);
      assert.ok(regras(validarTarefa(tarefaValida({ id: 'T1' }))).some((r) => r.startsWith('id:padrao:')));
      assert.deepEqual(regras(validarTarefa(tarefaValida({ status: 'feita' }))), ['status:enum']);
    });

    test('integracao válida em concluida passa (R3-02)', () => {
      for (const integracao of [
        { push: 'ok', pr: 'ok', urlPr: 'https://github.com/o/r/pull/7' },
        { push: 'ok', pr: 'falhou' },
        { push: null, pr: null },
      ]) {
        assert.deepEqual(validarTarefa(tarefaValida({ status: 'concluida', validacao: VALIDACAO, integracao })), [], JSON.stringify(integracao));
      }
    });

    test('integracao fora de concluida é recusada (R3-02)', () => {
      for (const status of ['pendente', 'em_andamento', 'em_validacao', 'reprovada', 'cancelada']) {
        const d = validarTarefa(tarefaValida({ status, integracao: { push: 'ok', pr: null } }));
        assert.deepEqual(regras(d), ['integracao:nao_permitido'], status);
      }
    });

    test('integracao com push ou pr fora do enum ok | falhou | null é recusada (R3-02)', () => {
      const base = { status: 'concluida', validacao: VALIDACAO };
      assert.deepEqual(regras(validarTarefa(tarefaValida({ ...base, integracao: { push: 'sim', pr: null } }))), ['integracao.push:enum']);
      assert.deepEqual(regras(validarTarefa(tarefaValida({ ...base, integracao: { push: 'ok', pr: 'pendente' } }))), ['integracao.pr:enum']);
      assert.deepEqual(regras(validarTarefa(tarefaValida({ ...base, integracao: { push: 'ok' } }))), ['integracao.pr:obrigatorio']);
      assert.ok(regras(validarTarefa(tarefaValida({ ...base, integracao: { push: 'ok', pr: 'ok', branch: 'main' } }))).includes('integracao.branch:nao_permitido'));
    });
  });

  describe('propostas do principal (RF-117)', () => {
    const proposta = { titulo: 'A', descricao: 'B', tipo: 'codigo', requisito: 'RF-001', criterios: [{ id: 'C1', texto: 'x' }] };

    test('separa propostas válidas e recusadas por índice', () => {
      const r = validarPropostas({ tarefas: [proposta, { ...proposta, criterios: [] }, { ...proposta, status: 'concluida' }] });
      assert.equal(r.validas.length, 1);
      assert.deepEqual(r.recusadas.map((x) => x.indice), [1, 2]);
      assert.deepEqual(regras(r.recusadas[0].erros), ['criterios:min_itens:1']);
      assert.deepEqual(regras(r.recusadas[1].erros), ['status:nao_permitido']);
    });

    test('saída fora do envelope é recusada inteira', () => {
      const r = validarPropostas({ itens: [] });
      assert.equal(r.validas.length, 0);
      assert.deepEqual(r.recusadas.map((x) => x.indice), [-1]);
    });

    test('esquemas de grill, revisão e validação do principal validam a saída estruturada', () => {
      assert.deepEqual(validar('principal-grill', { pergunta: 'Qual banco?', porque: 'p', opcoes: [{ rotulo: 'a', tradeoff: 't' }, { rotulo: 'b', tradeoff: 't' }] }), []);
      assert.deepEqual(regras(validar('principal-grill', { pergunta: 'Qual banco?' })), ['porque:obrigatorio']);
      assert.deepEqual(validar('principal-revisao', { itens: [{ regra: 'r', ok: false, observacao: 'o' }] }), []);
      assert.deepEqual(regras(validar('principal-validacao', { criterios: [{ id: 'C1', atendido: 'sim', evidencia: 'e' }] })), ['criterios[0].atendido:tipo:boolean']);
      assert.deepEqual(validar('grill-item', { pergunta: 'p', resposta: 'pulada', data: DATA }), []);
    });
  });

  describe('validador', () => {
    test('chavesDuplicadas aponta o caminho de cada repetição', () => {
      assert.deepEqual(chavesDuplicadas('{"a":{"b":1,"b":2},"c":[{"d":1,"d":"}"}]}'), ['a.b', 'c[0].d']);
      assert.deepEqual(chavesDuplicadas('{"a":"\\"a\\":1","b":1}'), []);
    });

    test('esquema desconhecido é erro de programação, não desvio', () => {
      assert.throws(() => validar('nao-existe', {}), /esquema desconhecido/);
    });
  });
});

describe('atomico', () => {
  function novoDir() { return mkdtempSync(join(tmpdir(), 'harness-atomico-')); }
  const semEspera = async () => {};

  test('leitor em laço nunca vê JSON parcial durante 200 escritas', async () => {
    const dir = novoDir();
    try {
      const destino = join(dir, 'estado.json');
      const montar = (n) => JSON.stringify({ n, enchimento: 'x'.repeat(200_000) });
      const nada = () => new Promise((r) => setTimeout(r, 1));
      let fim = false;
      let pausa = false; // o leitor se cala só durante o rename: no Windows, abrir o destino nesse instante dá EPERM (caso coberto pela retentativa)
      let lendo = false;
      let leituras = 0;
      const invalidas = [];
      const fs = {
        rename: async (...a) => {
          pausa = true;
          while (lendo) await nada();
          try { return await renameReal(...a); } finally { pausa = false; }
        },
      };
      await escreverAtomico(destino, montar(0), { dirHarness: dir, fs });
      const leitor = (async () => {
        while (!fim) {
          if (pausa) { await nada(); continue; }
          lendo = true;
          try {
            const txt = await readFile(destino, 'utf8');
            leituras += 1;
            try { JSON.parse(txt); } catch { invalidas.push(txt.length); }
          } finally { lendo = false; }
          await nada();
        }
      })();
      try {
        for (let i = 1; i <= 200; i += 1) await escreverAtomico(destino, montar(i), { dirHarness: dir, fs });
      } finally { fim = true; }
      await leitor;
      assert.deepEqual(invalidas, []);
      assert.ok(leituras > 20, `leituras concorrentes: ${leituras}`);
      assert.equal(JSON.parse(await readFile(destino, 'utf8')).n, 200);
      assert.deepEqual(await readdir(join(dir, 'tmp')), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('EBUSY transitório é retentado e a escrita conclui', async () => {
    const dir = novoDir();
    try {
      const destino = join(dir, 'a.json');
      let chamadas = 0;
      const esperas = [];
      const fs = { rename: async (...a) => { chamadas += 1; if (chamadas < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return renameReal(...a); } };
      await escreverAtomico(destino, '{"ok":true}', { dirHarness: dir, fs, esperar: async (ms) => { esperas.push(ms); } });
      assert.equal(chamadas, 3);
      assert.equal(esperas.length, 2);
      assert.equal(await readFile(destino, 'utf8'), '{"ok":true}');
      assert.deepEqual(await readdir(join(dir, 'tmp')), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('retentativa esgotada apaga o temporário e devolve erro estruturado', async () => {
    const dir = novoDir();
    try {
      const destino = join(dir, 'b.json');
      let chamadas = 0;
      const fs = { rename: async () => { chamadas += 1; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } };
      await assert.rejects(
        escreverAtomico(destino, '{}', { dirHarness: dir, fs, esperar: semEspera, tentativas: 4 }),
        (e) => {
          assert.ok(e instanceof ErroEscrita);
          assert.equal(e.codigo, 'escrita_falhou');
          assert.equal(e.retentavel, true);
          assert.equal(e.causa, 'EBUSY');
          assert.deepEqual(Object.keys(e.corpo()).sort(), ['codigo', 'erro', 'retentavel']);
          return true;
        });
      assert.equal(chamadas, 4);
      assert.deepEqual(await readdir(join(dir, 'tmp')), []);
      await assert.rejects(readFile(destino), { code: 'ENOENT' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('erro não transitório não retenta, é não retentável e apaga o temporário', async () => {
    const dir = novoDir();
    try {
      let chamadas = 0;
      const fs = { rename: async () => { chamadas += 1; throw Object.assign(new Error('sem permissão de pasta'), { code: 'EACCES' }); } };
      await assert.rejects(
        escreverAtomico(join(dir, 'c.json'), '{}', { dirHarness: dir, fs, esperar: semEspera }),
        (e) => e instanceof ErroEscrita && e.retentavel === false && e.causa === 'EACCES');
      assert.equal(chamadas, 1);
      assert.deepEqual(await readdir(join(dir, 'tmp')), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('destino fora de .harness/ é recusado sem tocar o disco', async () => {
    const dir = novoDir();
    try {
      await assert.rejects(
        escreverAtomico(join(dir, '..', 'fora.json'), '{}', { dirHarness: dir }),
        (e) => e instanceof ErroEscrita && e.codigo === 'fora_do_projeto' && e.retentavel === false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('lock', () => {
  const T0 = Date.parse('2026-12-12T10:00:00.000Z');
  const PID_MORTO = 424242;
  function novoDir() { return mkdtempSync(join(tmpdir(), 'harness-lock-')); }
  /** Relógio injetado: `esperar` só avança o tempo, sem dormir (RNF-105). */
  function relogio(inicio = T0) {
    const r = { t: inicio, esperas: [] };
    r.agora = () => r.t;
    r.esperar = async (ms) => { r.esperas.push(ms); r.t += ms; };
    return r;
  }
  function gravarLock(dir, registro) {
    writeFileSync(join(dir, '.lock'), JSON.stringify(registro));
  }
  const sobras = (dir) => readdirSync(dir).filter((n) => n.startsWith('.lock') && n !== '.lock');

  test('dois processos (fork) disputam o lock e nunca entram juntos na seção crítica', async () => {
    const dir = novoDir();
    const N = 25;
    const filho = join(AQUI, 'fixtures', 'lock-filho.js');
    try {
      const filhos = ['proc-a', 'proc-b'].map((dono) => fork(filho, [dir, dono, String(N)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
      const prontos = filhos.map((f) => once(f, 'message'));
      await Promise.all(prontos);
      const resultados = filhos.map((f) => once(f, 'message').then(([m]) => m));
      const saidas = filhos.map((f) => once(f, 'exit'));
      for (const f of filhos) f.send('ir');
      const finais = await Promise.all(resultados);
      await Promise.all(saidas);
      for (const r of finais) assert.equal(r.ok, true, r.erro);
      assert.deepEqual(finais.map((r) => r.sobreposicoes), [0, 0]);
      assert.equal(readFileSync(join(dir, 'contador.txt'), 'utf8'), String(2 * N));
      assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('.lock')), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('lock velho (mais de 120 s) com pid morto é tomado e o evento lock_tomado é auditado', async () => {
    const dir = novoDir();
    try {
      const anterior = { pid: PID_MORTO, dono: 'sessao-antiga', criadoEm: new Date(T0).toISOString() };
      gravarLock(dir, anterior);
      const r = relogio(T0 + 120_001);
      const eventos = [];
      const consultados = [];
      const lock = await adquirirLock(dir, {
        dono: 'harness-ui', pid: 1001, agora: r.agora, esperar: r.esperar,
        pidVivo: (p) => { consultados.push(p); return p !== PID_MORTO; },
        auditar: async (ev) => {
          // A auditoria roda já com o lock novo no disco: a escrita do evento fica sob lock (RNF-102).
          eventos.push({ ev, lockNoDisco: JSON.parse(readFileSync(join(dir, '.lock'), 'utf8')) });
        },
      });
      assert.deepEqual(consultados, [PID_MORTO]);
      assert.equal(eventos.length, 1);
      const { ev, lockNoDisco } = eventos[0];
      assert.deepEqual(validarLinhaAuditoria(ev), []);
      assert.equal(ev.tipo, 'lock_tomado');
      assert.deepEqual(ev.anterior, anterior);
      assert.equal(ev.dono, 'harness-ui');
      assert.equal(ev.data, new Date(T0 + 120_001).toISOString());
      assert.deepEqual(lockNoDisco, { pid: 1001, dono: 'harness-ui', criadoEm: new Date(T0 + 120_001).toISOString() });
      assert.deepEqual(lock.registro, lockNoDisco);
      assert.deepEqual(sobras(dir), []);
      assert.equal(await lock.liberar(), true);
      assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('.lock')), []);
      assert.equal(await lock.liberar(), false, 'liberar é idempotente');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('lock vivo leva a lock_ocupado retentável depois de 10 s do relógio injetado, com recuo', async () => {
    const dir = novoDir();
    try {
      const vivo = { pid: 2002, dono: 'outro-agente', criadoEm: new Date(T0 - 600_000).toISOString() };
      gravarLock(dir, vivo);
      const r = relogio();
      let auditado = false;
      await assert.rejects(
        adquirirLock(dir, { dono: 'harness-ui', pid: 1001, agora: r.agora, esperar: r.esperar, pidVivo: () => true, auditar: async () => { auditado = true; } }),
        (e) => {
          assert.ok(e instanceof ErroLock);
          assert.equal(e.codigo, 'lock_ocupado');
          assert.equal(e.retentavel, true);
          assert.deepEqual(Object.keys(e.corpo()).sort(), ['codigo', 'erro', 'retentavel']);
          return true;
        });
      assert.equal(r.t - T0, 10_000, 'desiste exatamente no prazo de 10 s');
      assert.ok(r.esperas.length >= 5, `tentativas: ${r.esperas.length}`);
      assert.ok(r.esperas[1] > r.esperas[0], 'o recuo cresce');
      assert.ok(r.esperas.every((ms) => ms > 0 && ms <= 1000), `esperas: ${r.esperas}`);
      assert.equal(auditado, false);
      assert.deepEqual(JSON.parse(readFileSync(join(dir, '.lock'), 'utf8')), vivo, 'lock vivo intacto');
      assert.deepEqual(sobras(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('lock recente com pid morto não é tomado antes de 120 s', async () => {
    const dir = novoDir();
    try {
      const recente = { pid: PID_MORTO, dono: 'sessao-caiu', criadoEm: new Date(T0 - 100_000).toISOString() };
      gravarLock(dir, recente);
      const r = relogio();
      await assert.rejects(
        adquirirLock(dir, { dono: 'harness-ui', pid: 1001, agora: r.agora, esperar: r.esperar, pidVivo: () => false, auditar: async () => {}, esperaMaxMs: 10_000 }),
        { codigo: 'lock_ocupado' });
      assert.deepEqual(JSON.parse(readFileSync(join(dir, '.lock'), 'utf8')), recente);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('corrida de tomada: quem vê abandono mas encontra o lock novo de outro restaura sem tomar', async () => {
    const dir = novoDir();
    try {
      gravarLock(dir, { pid: PID_MORTO, dono: 'sessao-antiga', criadoEm: new Date(T0).toISOString() });
      const novoDoOutro = { pid: 2002, dono: 'outro-processo', criadoEm: new Date(T0 + 130_000).toISOString() };
      let primeiro = true;
      // Entre a leitura (lock abandonado) e a retirada, o outro processo toma o lock abandonado.
      const fs = {
        rename: async (de, para) => {
          if (primeiro) { primeiro = false; gravarLock(dir, novoDoOutro); }
          return renameReal(de, para);
        },
      };
      const r = relogio(T0 + 130_000);
      const eventos = [];
      await assert.rejects(
        adquirirLock(dir, { dono: 'harness-ui', pid: 1001, fs, agora: r.agora, esperar: r.esperar, pidVivo: (p) => p !== PID_MORTO, auditar: async (ev) => { eventos.push(ev); } }),
        { codigo: 'lock_ocupado' });
      assert.deepEqual(eventos, [], 'nenhuma tomada foi auditada');
      assert.deepEqual(JSON.parse(readFileSync(join(dir, '.lock'), 'utf8')), novoDoOutro, 'o lock do outro foi restaurado');
      assert.deepEqual(sobras(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('liberar não apaga lock que já não é seu', async () => {
    const dir = novoDir();
    try {
      const r = relogio();
      const lock = await adquirirLock(dir, { dono: 'harness-ui', pid: 1001, agora: r.agora, esperar: r.esperar, pidVivo: () => true, auditar: async () => {} });
      const outro = { pid: 2002, dono: 'outro-processo', criadoEm: new Date(T0 + 1).toISOString() };
      gravarLock(dir, outro);
      assert.equal(await lock.liberar(), false);
      assert.deepEqual(JSON.parse(readFileSync(join(dir, '.lock'), 'utf8')), outro);
      assert.deepEqual(sobras(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('lock ilegível não é tomado: recente espera, antigo falha sem retentativa', async () => {
    const dir = novoDir();
    try {
      writeFileSync(join(dir, '.lock'), '{"pid":');
      const r = relogio();
      const base = { dono: 'harness-ui', pid: 1001, esperar: r.esperar, pidVivo: () => false, auditar: async () => {} };
      await assert.rejects(adquirirLock(dir, { ...base, agora: r.agora, idadeArquivo: async () => 1_000 }), { codigo: 'lock_ocupado', retentavel: true });
      await assert.rejects(adquirirLock(dir, { ...base, agora: r.agora, idadeArquivo: async () => 121_000 }), (e) => e.codigo === 'lock_ocupado' && e.retentavel === false && e.causa === 'lock_corrompido');
      assert.equal(readFileSync(join(dir, '.lock'), 'utf8'), '{"pid":');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('exige dono válido e registrador de auditoria (sem tomada silenciosa)', async () => {
    const dir = novoDir();
    try {
      await assert.rejects(adquirirLock(dir, { dono: '', auditar: async () => {} }), { codigo: 'validacao', retentavel: false });
      await assert.rejects(adquirirLock(dir, { dono: 'x'.repeat(201), auditar: async () => {} }), { codigo: 'validacao' });
      await assert.rejects(adquirirLock(dir, { dono: 'harness-ui' }), { codigo: 'validacao' });
      assert.deepEqual(readdirSync(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('store (API única de escrita, integração)', () => {
  const FILHO = join(AQUI, 'fixtures', 'store-filho.js');
  function novoDir() { return mkdtempSync(join(tmpdir(), 'harness-store-')); }
  const aud = async () => {};
  const novoStore = (dir, extra = {}) => criarStore({ dirHarness: dir, dono: 'teste', auditar: aud, ...extra });
  // Segredos de teste montados em tempo de execução, nunca literais.
  const chaveFalsa = () => ['sk', 'ant', 'api03', 'x'.repeat(40)].join('-');
  const fonte = () => versaoConfig('a', 0);

  test('dois processos (fork) escrevendo o mesmo arquivo 200 vezes deixam JSON válido e igual a uma das versões', async () => {
    const dir = novoDir();
    const N = 200;
    try {
      const filhos = ['proc-a', 'proc-b'].map((dono) => fork(FILHO, [dir, dono, String(N)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
      await Promise.all(filhos.map((f) => once(f, 'message')));
      const resultados = filhos.map((f) => once(f, 'message').then(([m]) => m));
      const saidas = filhos.map((f) => once(f, 'exit'));
      for (const f of filhos) f.send('ir');
      // Leitor contínuo: nunca bloqueia e nunca vê meia escrita. Lê a cada 5 ms. Em laço apertado (setImmediate) ele mantém
      // o destino quase sempre aberto, o que no Windows atrasa o rename dos filhos (medido: o teste leva ~12 s com ele e ~4 s com
      // a leitura a cada 5 ms) e, com a suíte cheia, um filho estoura a espera de 10 s do lock. Nenhum leitor real lê assim.
      const leitor = novoStore(dir);
      let leituras = 0;
      let rodando = true;
      const lendo = (async () => {
        while (rodando) {
          const t = await leitor.ler('config.json');
          if (t !== null) { JSON.parse(t); leituras += 1; }
          await new Promise((r) => setTimeout(r, 5)); // ver comentário acima: leitor contínuo, mas com cadência de leitor real
        }
      })();
      const finais = await Promise.all(resultados);
      await Promise.all(saidas);
      rodando = false;
      await lendo;
      for (const r of finais) assert.equal(r.ok, true, r.erro);
      const final = JSON.parse(await leitor.ler('config.json'));
      const possiveis = ['proc-a', 'proc-b'].flatMap((d) => Array.from({ length: N }, (_, i) => versaoConfig(d, i)));
      assert.ok(possiveis.some((v) => JSON.stringify(v) === JSON.stringify(final)), 'final deve ser igual a uma das versões gravadas');
      assert.deepEqual(validarConfig(final), []);
      assert.ok(leituras > 0);
      assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('.lock')), []);
      assert.deepEqual(readdirSync(join(dir, 'tmp')), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('segredo é recusado antes de qualquer gravação', async () => {
    const dir = novoDir();
    try {
      const s = novoStore(dir);
      await assert.rejects(
        s.escrever('plan/grill.md', `a chave é ${chaveFalsa()}`),
        (e) => e.codigo === 'segredo_detectado' && e.retentavel === false);
      assert.deepEqual(readdirSync(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('caminho fora de .harness/ é recusado (.., absoluto, unidade, link simbólico)', async () => {
    const dir = novoDir();
    const fora = mkdtempSync(join(tmpdir(), 'harness-fora-'));
    try {
      const s = novoStore(dir);
      for (const c of ['../fora.json', 'plan/../../x.md', join(fora, 'x.md'), 'C:/x.md', '/etc/x', '', 'plan//x.md', '.lock', 'tmp/x.json']) {
        await assert.rejects(s.escrever(c, '{}'), (e) => e.codigo === 'caminho_invalido', `caminho: ${JSON.stringify(c)}`);
      }
      let linkOk = true;
      try { symlinkSync(fora, join(dir, 'plan'), 'junction'); } catch { linkOk = false; }
      if (linkOk) {
        await assert.rejects(s.escrever('plan/grill.md', 'oi'), (e) => e.codigo === 'caminho_invalido');
        assert.deepEqual(readdirSync(fora), []);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); rmSync(fora, { recursive: true, force: true }); }
  });

  test('caminho e conteúdo fora do contrato são recusados sem gravar', async () => {
    const dir = novoDir();
    try {
      const s = novoStore(dir);
      await assert.rejects(s.escrever('qualquer.json', '{}'), (e) => e.codigo === 'fora_do_contrato');
      await assert.rejects(s.escrever('config.json', { versao: 1 }), (e) => e.codigo === 'contrato' && e.detalhes.length > 0);
      await assert.rejects(s.escrever('config.json', '{nao é json'), (e) => e.codigo === 'contrato');
      assert.deepEqual(readdirSync(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('leitura nunca bloqueia, nem com o lock ocupado, e arquivo ausente vira null', async () => {
    const dir = novoDir();
    try {
      const s = novoStore(dir);
      await s.escrever('config.json', fonte());
      const lock = await adquirirLock(dir, { dono: 'outro', auditar: aud });
      try {
        assert.deepEqual(JSON.parse(await s.ler('config.json')), fonte());
        assert.equal(await s.ler('plan/grill.md'), null);
        await assert.rejects(s.ler('../x'), (e) => e.codigo === 'caminho_invalido');
      } finally { await lock.liberar(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('escrita com lock ocupado falha com lock_ocupado retentável (relógio injetado) e não grava', async () => {
    const dir = novoDir();
    try {
      let t = Date.parse(DATA);
      const base = { agora: () => t, esperar: async (ms) => { t += ms; }, pid: process.pid };
      const lock = await adquirirLock(dir, { dono: 'outro', auditar: aud, ...base });
      try {
        const s = novoStore(dir, { ...base, pid: process.pid + 1 });
        await assert.rejects(s.escrever('config.json', fonte()), (e) => e.codigo === 'lock_ocupado' && e.retentavel === true);
        assert.equal(await s.ler('config.json'), null);
      } finally { await lock.liberar(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('EPERM persistente no rename vira erro estruturado retentável, sem engolir, e deixa o lock livre', async () => {
    const dir = novoDir();
    try {
      let tentativas = 0;
      const fs = {
        rename: async (de, para) => {
          if (!String(de).endsWith('.tmp')) return fsReal.rename(de, para); // o lock também usa rename
          tentativas += 1;
          throw Object.assign(new Error('bloqueado'), { code: 'EPERM' });
        },
      };
      const s = novoStore(dir, { fs, esperar: async () => {}, tentativasRename: 4 });
      await assert.rejects(s.escrever('config.json', fonte()), (e) => e.codigo === 'escrita_falhou' && e.retentavel === true && e.causa === 'EPERM');
      assert.equal(tentativas, 4);
      assert.deepEqual(readdirSync(dir).filter((n) => n.startsWith('.lock')), []);
      assert.equal(await novoStore(dir).ler('config.json'), null);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
