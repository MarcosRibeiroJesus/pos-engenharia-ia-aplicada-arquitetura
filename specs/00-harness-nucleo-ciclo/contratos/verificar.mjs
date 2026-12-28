// Prova o contrato no SQLite real: node verificar.mjs. Usa só banco temporário.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ESTE = fileURLToPath(import.meta.url);
const ler = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');
function abrir(arq) {
  const db = new DatabaseSync(arq);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;');
  return db;
}
function inserir(db, tabela, o) {
  const c = Object.keys(o);
  if (c.some((k) => !/^[a-z0-9_]+$/.test(k))) throw new Error('nome de coluna inválido');
  return db.prepare(`INSERT INTO ${tabela} (${c}) VALUES (${c.map(() => '?')})`).run(...Object.values(o)).lastInsertRowid;
}
function gravar(db, execucao, { texto, ...ev }) {
  db.exec('BEGIN IMMEDIATE'); // evento e conteúdo entram juntos ou não entram
  try {
    const id = inserir(db, 'eventos', { execucao_id: execucao, ...ev });
    if (texto !== undefined) {
      inserir(db, 'conteudos', { evento_id: id, texto, sha256: createHash('sha256').update(texto).digest('hex'),
        mascaras: 0, bytes_original: Buffer.byteLength(texto) });
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function encerrar(db, id, o) {
  db.prepare(`UPDATE execucoes SET ${Object.keys(o).map((k) => `${k}=?`)} WHERE id=?`).run(...Object.values(o), id);
}
const base = (id) => ({ id, agente: 'claude-code', motor: 'cli', versao_motor: 'x', modelo_pedido: 'padrao', projeto: 'p', perfil: 'restrito', iniciada_em: '2026-01-15T12:00:00.000Z' });
const em = '2026-01-15T12:00:01.000Z';

if (process.argv[2] === 'escritor') {
  const db = abrir(process.argv[3]);
  const id = `00000000-0000-4000-8000-0000000001${process.argv[4]}`;
  inserir(db, 'execucoes', base(id));
  for (let s = 1; s <= 500; s++) gravar(db, id, { seq: s, origem_id: `o${s}`, tipo_original: 't', passo: 'resposta', em, texto: `linha ${s} do escritor ${process.argv[4]}` });
  db.close();
  process.exit(0);
}

let falhas = 0;
const conferir = (nome, ok, extra = '') => { if (!ok) falhas++; console.log(`${ok ? 'ok   ' : 'FALHA'} ${nome}${extra ? ` -> ${extra}` : ''}`); };
const dir = mkdtempSync(join(tmpdir(), 'rastreio-'));
try {
  const arq = join(dir, 'r.sqlite');
  const db = abrir(arq);
  db.exec(ler('rastreio.sql'));
  const ex = JSON.parse(ler('exemplos.json'));
  for (const v of ex.validos) {
    try {
      inserir(db, 'execucoes', v.execucao);
      for (const e of v.eventos) gravar(db, v.execucao.id, e);
      encerrar(db, v.execucao.id, v.encerramento);
      const lidos = db.prepare('SELECT e.*, c.texto FROM eventos e LEFT JOIN conteudos c ON c.evento_id=e.id WHERE execucao_id=? ORDER BY seq').all(v.execucao.id);
      const iguais = lidos.length === v.eventos.length && v.eventos.every((e, i) => Object.entries(e).every(([k, x]) => lidos[i][k] === x));
      conferir(`válido: ${v.nome}`, iguais, 'lido igual ao gravado');
    } catch (e) { conferir(`válido: ${v.nome}`, false, e.message); }
  }
  let n = 0;
  for (const i of ex.invalidos) {
    const id = `00000000-0000-4000-8000-00000000${String(1000 + n++)}`;
    let erro;
    inserir(db, 'execucoes', base(id));
    gravar(db, id, { seq: 1, origem_id: 'o-1', tipo_original: 't', em, ...(i.com_pedido ? { passo: 'pedido_ferramenta', chamada_id: 'c1', ferramenta: 'Bash' } : { passo: 'mensagem' }) });
    const antes = db.prepare('SELECT count(*) c FROM eventos').get().c;
    try {
      if (i.execucao) inserir(db, 'execucoes', i.execucao);
      else if (i.encerrar) encerrar(db, id, { situacao: i.encerrar, encerrada_em: em });
      else gravar(db, id, i.evento);
    } catch (e) { erro = e.message; }
    conferir(`recusado: ${i.nome}`, Boolean(erro) && db.prepare('SELECT count(*) c FROM eventos').get().c === antes, erro ?? 'ACEITOU');
  }
  const recusa = (nome, sql) => { let m; try { db.exec(sql); } catch (e) { m = e.message; } conferir(`recusado: ${nome}`, Boolean(m), m ?? 'ACEITOU'); };
  recusa('alterar evento gravado', "UPDATE eventos SET passo='resposta' WHERE id=1");
  recusa('apagar evento', 'DELETE FROM eventos WHERE id=1');
  recusa('reabrir execução encerrada', "UPDATE execucoes SET situacao='em_andamento', encerrada_em=NULL WHERE situacao='concluida'");
  const grande = `início ${'dado '.repeat(1_000_000)} fimdotexto`;
  const idG = '00000000-0000-4000-8000-000000005000';
  inserir(db, 'execucoes', base(idG));
  gravar(db, idG, { seq: 1, origem_id: 'g', tipo_original: 't', passo: 'resposta', em, texto: grande });
  const volta = db.prepare('SELECT c.texto FROM conteudos c JOIN eventos e ON e.id=c.evento_id WHERE e.execucao_id=?').get(idG).texto;
  conferir('conteúdo de 5 MB volta inteiro, sem corte', volta === grande);
  const achar = (t) => db.prepare('SELECT count(*) c FROM busca WHERE busca MATCH ?').get(t).c;
  conferir('busca sem acento encontra texto com acento', achar('permissao') === 1);
  db.exec("DELETE FROM conteudos WHERE texto LIKE '%permissão%'");
  conferir('retenção apaga o texto da busca e mantém o evento', achar('permissao') === 0
    && db.prepare("SELECT count(*) c FROM eventos WHERE tipo_original='assistant.message'").get().c === 1);

  const saidas = await Promise.all(['01', '02', '03', '04'].map((k) => new Promise((r) => {
    spawn(process.execPath, ['--no-warnings', ESTE, 'escritor', arq, k], { stdio: 'inherit' }).on('close', r);
  })));
  const q = db.prepare("SELECT count(*) c, count(DISTINCT execucao_id) x, max(seq) m FROM eventos WHERE execucao_id LIKE '%0000000001__'").get();
  conferir('4 processos gravando juntos: 2000 eventos, nenhum perdido', saidas.every((s) => s === 0) && q.c === 2000 && q.x === 4 && q.m === 500, JSON.stringify(q));
  const ruins = db.prepare('SELECT texto, sha256 FROM conteudos').all().filter((l) => createHash('sha256').update(l.texto).digest('hex') !== l.sha256).length;
  conferir('nenhum conteúdo corrompido (sha256)', ruins === 0);
  db.close();
  // Sempre em conexão nova: numa conexão aberta antes de outro processo gravar no índice, o SQLite 3.51.3
  // acusa "fts5: corruption" sem haver corrupção (leitura desatualizada).
  const nova = abrir(arq);
  const integridade = nova.prepare('PRAGMA integrity_check').get().integrity_check;
  const orfaos = nova.prepare('PRAGMA foreign_key_check').all().length;
  let indice = 'ok';
  try { nova.exec("INSERT INTO busca(busca, rank) VALUES('integrity-check', 1)"); } catch (e) { indice = e.message; }
  nova.close();
  conferir('integridade do banco, das ligações e do índice', integridade === 'ok' && orfaos === 0 && indice === 'ok', `${integridade}, ${orfaos} órfãos, índice ${indice}`);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(falhas ? `${falhas} falha(s)` : 'contrato verificado');
process.exit(falhas ? 1 : 0);
