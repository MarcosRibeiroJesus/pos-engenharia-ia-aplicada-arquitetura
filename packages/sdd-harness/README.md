# `@marcosribeirojesus/sdd-harness`

Harness genérico de **Spec-Driven Development (SDD)** para orquestrar múltiplos agentes de código (**Claude Code**, **Google Antigravity** e **GitHub Copilot**) em múltiplos repositórios, reunindo em um único comando:

1. **Central de Terminais PTY em abas no navegador (`127.0.0.1:4318`)** — cada agente roda isolado em seu próprio terminal real com reconexão automática e scrollback de 256 KB.
2. **Conexão com GitHub e múltiplos projetos** — conecte sua conta do GitHub ao abrir a página, pesquise e inclua quantos repositórios desejar; nas execuções seguintes, os repositórios autorizados já aparecem prontos para seleção imediata.
3. **Painel de IA em tempo real (`127.0.0.1:4317`)** — telemetria local de tokens, cache, latência, saúde de cota e atribuição em SQLite (`node:sqlite`), sem enviar código ou transcrições para a nuvem.
4. **Bootstrap e CLI SDD** — inicializa `AGENTS.md`, constituição, templates SDD e controle de fases (`especificar → planejar → tarefas → analisar → implementar → verificar → publicar`) em qualquer repositório.

## Instalação e uso em até 5 passos

1. **Requisitos:** Node.js `>= 22.13` e `git` no `PATH` (opcional: `python3` para os scripts auxiliares de validação SDD e `gh` para autenticação em 1 clique).
2. **Instale globalmente (ou rode direto com `npx`):**
   ```bash
   npm install -g @marcosribeirojesus/sdd-harness
   ```
3. **Inicie o ecossistema completo:**
   ```bash
   sdd-harness
   ```
4. **Conecte seu GitHub no navegador:** na página que se abre em `http://127.0.0.1:4318`, autentique via GitHub CLI (`gh`), OAuth Device Flow ou Token Fine-grained e marque os repositórios que deseja incluir no Harness.
5. **Opere seus agentes:** alterne entre seus repositórios autorizados no seletor superior e abra abas dedicadas para Claude Code, Antigravity, GitHub Copilot ou Shell.

## Comandos da CLI

```bash
sdd-harness                       # Sobe Painel de IA + Harness UI e abre no navegador
sdd-harness up --no-open          # Sobe ambos os servidores sem abrir aba automática
sdd-harness ui --porta 4318       # Sobe apenas a interface de terminais e projetos
sdd-harness painel --porta 4317   # Sobe apenas o Painel de IA
sdd-harness bootstrap ./meu-repo  # Inicializa estrutura SDD genérica em um repositório
sdd-harness relatorio --formato md
sdd-harness estado status         # Executa comandos SDD no repositório ativo
```

## Segurança e privacidade

- Escuta exclusivamente em `127.0.0.1` por padrão, com proteção contra DNS rebinding (`Host`), CSWSH (`Origin`) e token efêmero por sessão (`X-Harness-Token`).
- Credenciais e lista de repositórios escolhidos ficam somente na máquina do usuário em `~/.sdd-harness/` (`0600`), nunca em `.git/config` nem em repositórios versionados.
