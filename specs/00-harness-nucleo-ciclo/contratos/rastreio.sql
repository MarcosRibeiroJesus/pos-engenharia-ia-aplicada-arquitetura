-- Contrato do registro do ciclo (RF-215). O banco recusa o que não cumprir o formato.
-- NULL significa "o agente não informou" (nao-medido). Nunca grave 0 no lugar de desconhecido.
-- Toda conexão que grava deve abrir com: foreign_keys=ON, busy_timeout=5000, secure_delete=ON.
-- PRAGMA integrity_check só em conexão nova (ver verificar.mjs).
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;

CREATE TABLE execucoes (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  execucao_pai TEXT REFERENCES execucoes(id),          -- quem mandou executar (ex.: o Claude principal)
  agente TEXT NOT NULL CHECK (agente IN ('claude-code','copilot','antigravity','codex')),
  motor TEXT NOT NULL CHECK (motor IN ('cli','agent-sdk')),
  versao_motor TEXT NOT NULL CHECK (versao_motor <> ''),
  sessao_motor TEXT,                                   -- id de sessão do próprio agente, para retomar
  projeto TEXT NOT NULL CHECK (projeto <> ''),
  tarefa TEXT, papel TEXT, aba TEXT,
  modelo_pedido TEXT NOT NULL CHECK (modelo_pedido <> ''), -- o escolhido; 'padrao' = o agente decide
  modelo_usado TEXT,                                   -- o informado pelo agente
  perfil TEXT NOT NULL CHECK (perfil IN ('restrito','amplo')),
  iniciada_em TEXT NOT NULL CHECK (iniciada_em GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
  encerrada_em TEXT CHECK (encerrada_em IS NULL OR encerrada_em GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
  situacao TEXT NOT NULL DEFAULT 'em_andamento' CHECK (situacao IN ('em_andamento','concluida','falhou','interrompida')),
  tokens_entrada INTEGER CHECK (tokens_entrada >= 0),
  tokens_saida INTEGER CHECK (tokens_saida >= 0),
  custo_microusd INTEGER CHECK (custo_microusd >= 0),  -- inteiro: US$ 0,042192 = 42192
  CHECK ((situacao = 'em_andamento') = (encerrada_em IS NULL)),
  CHECK (motor = 'cli' OR agente = 'claude-code'),
  CHECK (execucao_pai IS NULL OR execucao_pai <> id)
) STRICT;

CREATE TABLE eventos (
  id INTEGER PRIMARY KEY,
  execucao_id TEXT NOT NULL REFERENCES execucoes(id),
  seq INTEGER NOT NULL CHECK (seq >= 1),
  origem_id TEXT NOT NULL CHECK (origem_id <> ''),     -- chave estável do evento na origem; impede duplicar
  tipo_original TEXT NOT NULL CHECK (tipo_original <> ''),
  passo TEXT NOT NULL CHECK (passo IN ('mensagem','resposta','pedido_ferramenta','inicio_ferramenta',
    'resultado_ferramenta','negacao_ferramenta','historico','erro','fim','desconhecido')),
  em TEXT NOT NULL CHECK (em GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z'),
  turno INTEGER CHECK (turno >= 1),
  chamada_id TEXT, ferramenta TEXT, servidor_mcp TEXT,
  ok INTEGER CHECK (ok IN (0,1)),
  erro_tipo TEXT CHECK (erro_tipo IN ('transitorio','validacao','negocio','permissao','nao_classificado')),
  retentavel INTEGER CHECK (retentavel IN (0,1)),
  duracao_ms INTEGER CHECK (duracao_ms >= 0),
  motivo_fim TEXT CHECK (motivo_fim IN ('concluido','teto_turnos','teto_custo','teto_tempo','cota','autenticacao','cancelado','processo_encerrado','erro')),
  UNIQUE (execucao_id, seq),
  UNIQUE (execucao_id, origem_id),
  -- cada passo exige os seus campos e proíbe os dos outros
  CHECK ((passo IN ('pedido_ferramenta','inicio_ferramenta','resultado_ferramenta','negacao_ferramenta'))
         = (chamada_id IS NOT NULL AND ferramenta IS NOT NULL)),
  CHECK ((chamada_id IS NULL) = (ferramenta IS NULL)),
  CHECK (servidor_mcp IS NULL OR ferramenta IS NOT NULL),
  CHECK ((passo = 'resultado_ferramenta') = (ok IS NOT NULL)),
  CHECK ((passo IN ('erro','negacao_ferramenta') OR ok IS 0) = (erro_tipo IS NOT NULL)),
  CHECK (passo <> 'negacao_ferramenta' OR erro_tipo IS 'permissao'),
  CHECK ((erro_tipo IS NULL) = (retentavel IS NULL)),
  CHECK (retentavel IS NOT 1 OR erro_tipo IS 'transitorio'),
  CHECK ((passo = 'fim') = (motivo_fim IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX ux_pedido ON eventos(execucao_id, chamada_id) WHERE passo = 'pedido_ferramenta';
CREATE UNIQUE INDEX ux_desfecho ON eventos(execucao_id, chamada_id) WHERE passo IN ('resultado_ferramenta','negacao_ferramenta');
CREATE INDEX ix_eventos_busca ON eventos(ferramenta, erro_tipo, em);

-- Conteúdo separado: se houver retenção, ela apaga o texto pela data do evento e mantém os metadados.
-- Padrão: retenção indeterminada (nada é apagado).
CREATE TABLE conteudos (
  evento_id INTEGER PRIMARY KEY REFERENCES eventos(id),
  texto TEXT NOT NULL,                                 -- inteiro, sem corte; só os segredos são mascarados
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'), -- do texto já mascarado
  mascaras INTEGER NOT NULL CHECK (mascaras >= 0),
  bytes_original INTEGER NOT NULL CHECK (bytes_original >= 0)
) STRICT;

-- O que não couber no contrato vem para cá, já mascarado, em vez de sumir.
CREATE TABLE quarentena (
  id INTEGER PRIMARY KEY,
  execucao_id TEXT, recebido_em TEXT NOT NULL,
  motivo TEXT NOT NULL, linha_mascarada TEXT NOT NULL
) STRICT;

CREATE VIRTUAL TABLE busca USING fts5(texto, content='conteudos', content_rowid='evento_id', tokenize='unicode61 remove_diacritics 2');
INSERT INTO busca(busca, rank) VALUES ('secure-delete', 1);
CREATE TRIGGER conteudo_ai AFTER INSERT ON conteudos BEGIN INSERT INTO busca(rowid, texto) VALUES (NEW.evento_id, NEW.texto); END;
CREATE TRIGGER conteudo_ad AFTER DELETE ON conteudos BEGIN INSERT INTO busca(busca, rowid, texto) VALUES ('delete', OLD.evento_id, OLD.texto); END;
CREATE TRIGGER conteudo_imutavel BEFORE UPDATE ON conteudos BEGIN SELECT RAISE(ABORT, 'conteudo e imutavel'); END;

CREATE TRIGGER evento_regras BEFORE INSERT ON eventos BEGIN
  SELECT RAISE(ABORT, 'execucao inexistente ou encerrada') WHERE NOT EXISTS (SELECT 1 FROM execucoes WHERE id = NEW.execucao_id AND situacao = 'em_andamento');
  SELECT RAISE(ABORT, 'seq fora de ordem') WHERE NEW.seq <> (SELECT COALESCE(MAX(seq), 0) + 1 FROM eventos WHERE execucao_id = NEW.execucao_id);
  SELECT RAISE(ABORT, 'evento depois do fim') WHERE EXISTS (SELECT 1 FROM eventos WHERE execucao_id = NEW.execucao_id AND passo = 'fim');
  SELECT RAISE(ABORT, 'desfecho sem pedido da mesma ferramenta') WHERE NEW.passo IN ('inicio_ferramenta','resultado_ferramenta','negacao_ferramenta')
    AND NOT EXISTS (SELECT 1 FROM eventos WHERE execucao_id = NEW.execucao_id AND chamada_id = NEW.chamada_id AND ferramenta = NEW.ferramenta AND passo = 'pedido_ferramenta');
END;
CREATE TRIGGER evento_imutavel BEFORE UPDATE ON eventos BEGIN SELECT RAISE(ABORT, 'evento e imutavel'); END;
CREATE TRIGGER evento_permanente BEFORE DELETE ON eventos BEGIN SELECT RAISE(ABORT, 'evento nao pode ser apagado'); END;
CREATE TRIGGER execucao_permanente BEFORE DELETE ON execucoes BEGIN SELECT RAISE(ABORT, 'execucao nao pode ser apagada'); END;
CREATE TRIGGER execucao_encerrada BEFORE UPDATE ON execucoes BEGIN
  SELECT RAISE(ABORT, 'execucao encerrada e imutavel') WHERE OLD.situacao <> 'em_andamento';
  SELECT RAISE(ABORT, 'identidade da execucao e imutavel') WHERE NEW.id IS NOT OLD.id OR NEW.agente IS NOT OLD.agente OR NEW.motor IS NOT OLD.motor
    OR NEW.projeto IS NOT OLD.projeto OR NEW.execucao_pai IS NOT OLD.execucao_pai OR NEW.iniciada_em IS NOT OLD.iniciada_em
    OR NEW.modelo_pedido IS NOT OLD.modelo_pedido;
  SELECT RAISE(ABORT, 'encerramento sem evento fim') WHERE NEW.situacao IN ('concluida','falhou')
    AND NOT EXISTS (SELECT 1 FROM eventos WHERE execucao_id = OLD.id AND passo = 'fim');
  SELECT RAISE(ABORT, 'concluida exige fim concluido') WHERE NEW.situacao = 'concluida'
    AND NOT EXISTS (SELECT 1 FROM eventos WHERE execucao_id = OLD.id AND motivo_fim = 'concluido');
END;
