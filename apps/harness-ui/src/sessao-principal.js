// Sessão do agente principal: chat e contexto (T052, RF-109, H3.a, H5.a).
// O motor é injetável (interface da T050). O session_id e a transcrição ficam no estado local
// do projeto (fora do repositório, D-091); o repositório só é lido, nunca escrito aqui.
import { promises as fsReal } from 'node:fs';
import { isAbsolute, join, sep, resolve } from 'node:path';
import { erro } from './motor-chat/interface.js';

const MAX_ARQUIVO = 200_000;

export function criarSessaoPrincipal({ motor, estado, projetoId, raiz, fs = fsReal, agora = () => new Date().toISOString() }) {
  const contexto = [];

  /** Resolve `caminho` dentro de `raiz`; recusa `..`, absoluto e qualquer link simbólico no caminho. */
  async function resolverDentro(caminho) {
    if (typeof caminho !== 'string' || caminho.trim() === '') return erro('validacao', 'caminho vazio');
    if (isAbsolute(caminho) || /^[A-Za-z]:/.test(caminho) || caminho.startsWith('/') || caminho.startsWith('\\')) {
      return erro('validacao', 'caminho absoluto recusado: indique um caminho relativo ao repositório');
    }
    const partes = caminho.split(/[\\/]+/).filter((p) => p !== '' && p !== '.');
    if (partes.includes('..')) return erro('validacao', 'caminho com ".." recusado');
    let atual = resolve(raiz);
    for (const p of partes) {
      atual = join(atual, p);
      let st;
      try { st = await fs.lstat(atual); } catch { return erro('validacao', `arquivo não encontrado: ${caminho}`); }
      if (st.isSymbolicLink()) return erro('validacao', `link simbólico recusado: ${caminho}`);
    }
    const base = resolve(raiz) + sep;
    if (!(atual + sep).startsWith(base) || atual === resolve(raiz)) return erro('validacao', 'caminho fora do repositório');
    return { ok: true, absoluto: atual, relativo: partes.join('/') };
  }

  return {
    colarTexto(texto) {
      if (typeof texto !== 'string' || texto.trim() === '') return erro('validacao', 'texto vazio');
      contexto.push({ tipo: 'texto', texto });
      return { ok: true };
    },

    async indicarArquivo(caminho) {
      const r = await resolverDentro(caminho);
      if (!r.ok) return r;
      // Conferência e leitura pelo mesmo descritor: o arquivo não pode ser trocado entre uma e outra.
      let arquivo;
      try { arquivo = await fs.open(r.absoluto, 'r'); } catch (e) {
        return erro('validacao', e?.code === 'EISDIR' ? `não é um arquivo: ${caminho}` : `arquivo não encontrado: ${caminho}`);
      }
      try {
        const st = await arquivo.stat();
        if (!st.isFile()) return erro('validacao', `não é um arquivo: ${caminho}`);
        if (st.size > MAX_ARQUIVO) return erro('validacao', `arquivo grande demais para o contexto: ${caminho}`);
        const texto = await arquivo.readFile('utf8');
        contexto.push({ tipo: 'arquivo', caminho: r.relativo, texto });
        return { ok: true, caminho: r.relativo };
      } finally {
        await arquivo.close();
      }
    },

    contexto: () => contexto.map((c) => ({ ...c })),
    limparContexto() { contexto.length = 0; },

    async enviar(mensagem, { esquema } = {}) {
      const partes = contexto.map((c) => (c.tipo === 'arquivo' ? `[arquivo ${c.caminho}]\n${c.texto}` : `[texto colado]\n${c.texto}`));
      const completa = partes.length ? `${partes.join('\n\n')}\n\n${mensagem}` : mensagem;
      const salvo = await estado.carregar(projetoId, 'sessao.json');
      const sessionId = salvo?.session_id ?? undefined;
      const r = await motor.enviar({ sessionId, mensagem: completa, esquema });
      if (!r || r.ok !== true) return r; // erro estruturado do motor, repassado como valor
      await estado.salvar(projetoId, 'sessao.json', { ...(salvo ?? {}), session_id: r.sessionId ?? sessionId ?? null });
      await estado.anexarChat(projetoId, { papel: 'usuario', texto: mensagem, em: agora() });
      await estado.anexarChat(projetoId, { papel: 'assistente', texto: r.texto ?? '', em: agora() });
      return r;
    },

    chat: () => estado.lerChat(projetoId),
  };
}
