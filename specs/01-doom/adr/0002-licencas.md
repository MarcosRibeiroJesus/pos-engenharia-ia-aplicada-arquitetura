# ADR-0002: Licenças do port, Freedoom, YOLO e TF.js

- **Status:** proposto (vai com o plano); escolha do modelo **pendente** (D01-P11)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
O jogo é público no GitHub Pages (D-098). O RNF-005 exige a licença de cada dependência conferida na fonte oficial, com data, incluindo as obrigações de servir o port e o modelo num site público. Nesta sessão eu não tinha como abrir os arquivos de licença (só busca na web). Então registro o que encontrei e marco **NÃO VERIFICADO** o que não foi conferido no arquivo oficial.

## Decisão
| Dependência | Licença indicada | Onde vi (2026-12-12) | Status | Obrigação ao publicar no Pages |
|---|---|---|---|---|
| Chocolate Doom (base do port) | GPL-2.0 ou posterior | Doom Wiki e índice de pacotes (Guix); arquivo `COPYING` em [chocolate-doom/chocolate-doom](https://github.com/chocolate-doom/chocolate-doom) não aberto | **NÃO VERIFICADO** | código-fonte do port modificado no repositório, aviso de modificação, cópia da GPL |
| `cloudflare/doom-wasm` (fork WASM) | GPL-2.0 | índice ecosyste.ms (sincronizado em out/2024) e README citado em busca; [repositório](https://github.com/cloudflare/doom-wasm) não aberto | **NÃO VERIFICADO** | idem |
| Freedoom (assets) | BSD-3-Clause | página [About](https://freedoom.github.io/about.html) do projeto (vista em busca) e `debian/copyright`; `COPYING` em [freedoom/freedoom](https://github.com/freedoom/freedoom/blob/master/COPYING) não aberto | **NÃO VERIFICADO** no arquivo | manter o aviso de copyright e a licença junto do WAD |
| TensorFlow.js | Apache-2.0 | metadados do npm `@tensorflow/tfjs` e do repositório; `LICENSE` em [tensorflow/tfjs](https://github.com/tensorflow/tfjs) não aberto | **NÃO VERIFICADO** no arquivo | incluir a licença e o `NOTICE`, se houver |
| Ultralytics YOLO11 (candidato) | AGPL-3.0 ou Enterprise | [página de licença da Ultralytics](https://www.ultralytics.com/legal/agpl-3-0-software-license) e post "Is YOLO free for commercial use" vistos em busca: modelos treinados ficam sob AGPL por padrão | **NÃO VERIFICADO** | publicar o código da solução sob AGPL-3.0; os pesos ajustados herdam a AGPL |
| Doom original (IWAD) | proprietário | — | não usado | nenhum arquivo original no repositório, no build ou no Pages (RF-001) |

- A compatibilidade "GPL-2.0-ou-posterior + AGPL-3.0" depende de o port ser de fato "ou posterior". Só vale depois da conferência no `COPYING`.
- Downloads no build (Freedoom, modelo) com URL e SHA-256 fixos; o build falha se o hash mudar.
- **Gate:** a fase publicar não começa com nenhuma linha NÃO VERIFICADO (tarefa de verificação da fase tarefas).

## Alternativas rejeitadas
- **Registrar as licenças de memória:** viola o Art. VIII.
- **Modelo da aula:** a spec decidiu modelo oficial de fonte pública baixado no build (P3=A), e nenhum arquivo do curso entra no repositório.

## Trade-offs
A AGPL dá export oficial para TF.js, ao custo de copyleft forte na pasta do jogo. Um modelo Apache-2.0 evita o copyleft, mas a conversão para TF.js não é oficial.

## Custo
Nenhum (Enterprise da Ultralytics seria custo e é decisão do dono).

## Risco
Publicar com licença errada. Mitigado pelo gate de publicação e pela verificação no arquivo oficial.

## Tarefas da prova exercitadas
5.6 (proveniência: cada afirmação com fonte, data e grau de certeza).

## Curso Skilljar relacionado
*AI Fluency* (uso responsável e proveniência).

## O que um arquiteto sênior faria em produção
Um SBOM com licenças por artefato (inclusive pesos de modelo), checado no CI contra uma lista de licenças permitidas pelo jurídico, e aprovação explícita para qualquer copyleft.
