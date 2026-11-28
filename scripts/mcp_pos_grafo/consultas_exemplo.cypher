// Consultas Cypher para explorar o Grafo de Conhecimento da Pós no Neo4j for VS Code
// Atalho no VS Code: posicione o cursor em uma consulta e pressione Ctrl+Enter

// 1. Contagem de nós por tipo no grafo
MATCH (n)
RETURN labels(n)[0] AS tipo_no, count(*) AS total
ORDER BY total DESC;

// 2. Contagem de relacionamentos por tipo
MATCH ()-[r]->()
RETURN type(r) AS tipo_relacao, count(*) AS total
ORDER BY total DESC;

// 3. Visão geral das disciplinas (aulas e materiais PDF)
MATCH (d:Disciplina)
OPTIONAL MATCH (d)-[:TEM_AULA]->(a:Aula)
OPTIONAL MATCH (d)-[:TEM_MATERIAL]->(m:MaterialPDF)
RETURN d.codigo AS codigo,
       d.nome AS disciplina,
       count(DISTINCT a) AS total_aulas,
       count(DISTINCT m) AS total_pdfs
ORDER BY d.codigo;

// 4. Visualizar subgrafo de uma disciplina (ex.: D03 - MCP) com aulas e conceitos
MATCH (d:Disciplina {codigo: 'D03'})-[r1:TEM_AULA]->(a:Aula)
OPTIONAL MATCH (a)-[r2:MENCIONA_CONCEITO]->(c:Conceito)
RETURN d, r1, a, r2, c
LIMIT 80;

// 5. Ranking dos conceitos, ferramentas e repositórios mais citados nas aulas e PDFs
MATCH (origem)-[:MENCIONA_CONCEITO]->(c:Conceito)
RETURN c.nome AS conceito,
       c.tipo AS categoria,
       c.url AS url,
       count(origem) AS mencoes
ORDER BY mencoes DESC
LIMIT 20;

// 6. Linha do tempo encadeada (PROXIMO_TRECHO) de uma aula específica
MATCH (a:Aula {disciplina: 'D03', aula: 6})-[:TEM_TRECHO]->(t1:TrechoLegenda)
OPTIONAL MATCH (t1)-[prox:PROXIMO_TRECHO]->(t2:TrechoLegenda)
RETURN t1.indice AS idx, t1.inicio_ts AS inicio, t1.fim_ts AS fim, t1.texto AS fala, prox, t2
ORDER BY t1.indice
LIMIT 15;

// 7. Explorar materiais PDF e páginas que mencionam conceitos técnicos
MATCH (d:Disciplina)-[:TEM_MATERIAL]->(m:MaterialPDF)-[:TEM_PAGINA]->(p:PaginaPDF)-[:MENCIONA_CONCEITO]->(c:Conceito)
RETURN d.codigo AS disciplina,
       m.titulo AS pdf,
       p.pagina AS pagina,
       c.nome AS conceito,
       c.url AS url
ORDER BY d.codigo, m.titulo, p.pagina
LIMIT 40;
