// Gate de conclusão, etapa 1: testes por código (ADR-0005, RF-124, H5.e).
// Roda os testes confirmados da tarefa no worktree, no commit avaliado. Código de saída ≠ 0,
// teste não confirmado, tarefa sem testes ou HEAD diferente do commit avaliado reprovam SEM
// chamar o motor (o modelo nunca opina sobre o que o código já reprova).
// O resultado tem o formato de `validacao.testes[]` + `validacao.commit` do esquema da tarefa.
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';

const execFilePadrao = promisify(execFileCb);

/** HEAD do worktree por `git rev-parse HEAD` (execFile, sem shell). */
export function lerHeadGit(cwd, execFile = execFilePadrao) {
  return execFile('git', ['rev-parse', 'HEAD'], { cwd, shell: false, windowsHide: true, encoding: 'utf8' })
    .then(({ stdout }) => String(stdout).trim());
}

/**
 * @param {{ testes: ReturnType<import('./testes-confirmados.js').criarTestesConfirmados>,
 *   lerHead?: (cwd:string)=>Promise<string> }} opcoes
 */
export function criarGateConclusao({ testes, lerHead = lerHeadGit } = {}) {
  if (!testes || typeof testes.classificar !== 'function' || typeof testes.executar !== 'function') {
    throw new TypeError('criarGateConclusao exige `testes` (criarTestesConfirmados)');
  }
  const reprovar = (commit, motivo, extra = {}) => ({ aprovado: false, commit, testes: [], motivo, aviso: null, ...extra });

  /**
   * @param {{ comandos: string[], cwd: string, commit: string, motor?: () => Promise<any> }} p
   *   `motor` só é chamado se todos os testes passarem; o retorno vai em `avaliacao`.
   */
  async function avaliar({ comandos, cwd, commit, motor } = {}) {
    if (typeof cwd !== 'string' || cwd === '') throw new TypeError('avaliar exige `cwd`');
    if (typeof commit !== 'string' || commit === '') throw new TypeError('avaliar exige `commit`');
    let head;
    try { head = await lerHead(cwd); } catch { head = null; }
    if (head !== commit) {
      return reprovar(commit, 'commit_divergente', { head, aviso: 'HEAD do worktree diferente do commit avaliado' });
    }
    if (!Array.isArray(comandos) || comandos.length === 0) return reprovar(commit, 'sem_testes', { aviso: 'tarefa sem comando de teste' });
    const cls = await testes.classificar(comandos);
    if (cls.aviso) {
      return reprovar(commit, 'teste_nao_confirmado', { aviso: cls.aviso, naoConfirmados: [...cls.naoConfirmados, ...cls.recusados.map((r) => r.comando)] });
    }
    const resultados = [];
    for (const comando of comandos) resultados.push(await testes.executar(comando, { cwd }));
    const falhou = resultados.some((r) => r.codigo !== 0);
    // Um commit novo durante os testes invalida a prova.
    let depois = null;
    try { depois = await lerHead(cwd); } catch { /* tratado abaixo */ }
    if (depois !== commit) return reprovar(commit, 'commit_divergente', { testes: resultados, head: depois, aviso: 'HEAD mudou durante os testes' });
    if (falhou) return { aprovado: false, commit, testes: resultados, motivo: 'teste_falhou', aviso: null };
    const avaliacao = typeof motor === 'function' ? await motor() : undefined;
    return { aprovado: true, commit, testes: resultados, motivo: null, aviso: null, ...(avaliacao === undefined ? {} : { avaliacao }) };
  }

  return { avaliar };
}
