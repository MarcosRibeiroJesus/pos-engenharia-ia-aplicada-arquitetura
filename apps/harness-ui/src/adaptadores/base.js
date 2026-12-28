// Interface comum dos adaptadores de agente de execução (T060, RF-116). Os adaptadores concretos
// (claude-code, codex, antigravity, copilot) entram na lista de test/adaptadores.contrato.test.js.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { spawn as spawnReal } from 'node:child_process';
import { resolverExecutavel } from '../perfis.js';
import { ambienteDoFilho, verificarRepositorio } from './ambiente-filho.js';

export const INTERFACE = Object.freeze(['disponivel', 'iniciar', 'retomar', 'parar', 'classificar', 'versao']);
export const CATEGORIAS = Object.freeze(['ok', 'cota_esgotada', 'auth', 'desconhecido']);

/** Devolve a lista de métodos que faltam (vazia = conforme). */
export function validarAdaptador(adaptador) {
  return INTERFACE.filter((m) => typeof adaptador?.[m] !== 'function');
}

const execFileP = promisify(execFile);

/**
 * Esqueleto compartilhado: resolve o executável, monta o ambiente do filho (RF-129 b), recusa em falha
 * fechada e faz o spawn sem shell. O adaptador concreto fornece `comandoBase`, `montarArgv` e `classificar`.
 */
export function criarAdaptadorBase({ comandoBase, montarArgv, classificar, flagVersao = ['--version'] }, deps = {}) {
  const spawn = deps.spawn ?? spawnReal;
  const resolver = deps.resolver ?? ((c) => resolverExecutavel(c));
  const executar = deps.executar ?? ((cmd, args) => execFileP(cmd, args, { shell: false, windowsHide: true, timeout: 15000 }));

  async function disponivel() {
    const r = resolver(comandoBase);
    return r.ok ? { disponivel: true, comando: r.comando } : { disponivel: false, motivo: r.codigo ?? 'nao_encontrado' };
  }

  async function versao() {
    const r = resolver(comandoBase);
    if (!r.ok) return null;
    const { stdout } = await executar(r.comando, [...r.args, ...flagVersao]);
    return String(stdout).trim();
  }

  async function lancar(pedido, sessaoId) {
    const r = resolver(comandoBase);
    if (!r.ok) {
      const e = new Error(`agente '${comandoBase}' indisponível`);
      e.codigo = r.codigo ?? 'nao_encontrado';
      throw e;
    }
    const { repo, harnessHome, env = process.env, cwd = repo, chaveApi } = pedido;
    const envFilho = ambienteDoFilho(env, { repo, harnessHome, chaveApi, gitVersao: deps.gitVersao });
    verificarRepositorio({ repo, envFilho, lerConfigEfetiva: deps.lerConfigEfetiva, lerRemotos: deps.lerRemotos });
    const argv = [...r.args, ...montarArgv({ ...pedido, sessaoId, perfil: pedido.perfil ?? 'restrito' })];
    const filho = spawn(r.comando, argv, { cwd, env: envFilho, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    return { filho, comando: r.comando, argv };
  }

  return {
    disponivel,
    versao,
    iniciar: (pedido) => lancar(pedido, undefined),
    retomar: (pedido) => lancar(pedido, pedido.sessaoId),
    parar: async (handle) => { handle?.filho?.kill?.(); },
    classificar,
  };
}
