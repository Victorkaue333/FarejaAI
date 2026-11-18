# AGENTS.md — Fareja.AI

> Entrada operacional para agentes de programação (Claude Code, Codex, Cursor e similares) que trabalham neste repositório. As regras de comportamento do Claude Code estão em [CLAUDE.md](CLAUDE.md); este arquivo cobre leitura, mapa, comandos e limites de atuação.

> **Estado em 2026-11-18 (Fase 1.2):** fundação executável criada e testada localmente em todas as pastas (ver `docs/reports/fase-1.2-fundacao.md`). O Git ainda rastreia só o `README.md`: nada foi commitado. Places API real, WhatsApp real e campanhas não estão ativos.

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/docs/AGENTS.orig.md](docs/archive/pre-fase-1.1/docs/AGENTS.orig.md).

---

## 1. Antes de agir

**Primeiro passo de qualquer tarefa: consultar o grafo do Graphify** em `graphify-out/` (`graphify query "<pergunta>"`, `graphify path`, `graphify explain`) e só então abrir os arquivos que ele indicar. Regra detalhada em [CLAUDE.md](CLAUDE.md), seção "Mapa do código (graphify)".

Leia, nesta ordem, antes de propor ou alterar qualquer arquivo:

1. [spec/rastreabilidade.md](docs/spec/rastreabilidade.md) — IDs canônicos de requisitos (FR/NFR), telas (SCR), entidades e testes planejados. É a única fonte de definição de requisitos.
2. [contracts/README.md](docs/contracts/README.md), com os [schemas](docs/contracts/schemas/) e as especificações [openapi.backend.v1.yaml](docs/contracts/openapi.backend.v1.yaml) e [openapi.ai-engine.v1.yaml](docs/contracts/openapi.ai-engine.v1.yaml) — tipos, máquinas de estado e motor de decisão.
3. [spec/plano-fundacao.md](docs/spec/plano-fundacao.md) — versões selecionadas, estrutura por pasta, containers, variáveis de ambiente, comandos planejados e tarefas por agente.
4. [DECISIONS.md](docs/DECISIONS.md) — ADRs; ADR-01 a ADR-06 e ADR-10 estão aceitos para planejamento, os demais seguem como proposta.
5. [spec/spec-driven-development.md](docs/spec/spec-driven-development.md), [PRD.md](docs/PRD.md), [ARCHITECTURE.md](docs/ARCHITECTURE.md) e [DESIGN.md](docs/DESIGN.md), conforme o domínio da tarefa.

Em seguida, confirme o estado real com `git status` e uma listagem das pastas: a documentação descreve o alvo, não o que existe. Quando documento e repositório divergirem, registre a divergência no relatório da tarefa em vez de escolher um lado em silêncio. Cite sempre o ID do requisito (por exemplo, `FR-PROS-002`) que justifica a mudança.

## 2. Mapa do repositório

| Caminho | Estado em 2026-11-18 | Conteúdo planejado (plano-fundacao §3) | Responsável (plano-fundacao §8) |
|---|---|---|---|
| `frontend/` | só `public/` com 8 logotipos `.webp` | Next.js App Router, `src/features/`, `src/components/ui/`, `src/styles/tokens.css` | agente Frontend |
| `backend/` | NestJS modular + `gateways/whatsapp/` (pacote próprio) | NestJS: `src/modules/*` (inclui `prospecting`), `src/infra/*`, `src/common/*`, processo `worker` | agente Backend |
| `ai_engine/` | FastAPI + uv implementado | FastAPI + uv: `src/fareja_ai/`, `tests/{unit,golden}` | agente AI Engine |
| `database/` | pacote `@fareja/database` (Prisma 7.10.1) | `prisma/schema.prisma`, `prisma/migrations/`, `seeds/` fictícios | agente Database |
| `docker/` | compose + Dockerfiles validados | `compose.yml`, `compose.dev.yml`, `docker/<serviço>/Dockerfile` | agente Docker/DevOps |
| `docs/contracts/` | proposta v1 | schemas JSON e OpenAPI; alteração só pelo Tech Lead | Tech Lead |
| `docs/spec/` | proposta v1 | rastreabilidade, plano da fundação, SDD | Tech Lead |
| `docs/archive/pre-fase-1.1/` | arquivo histórico | versões anteriores dos documentos; somente leitura | — |
| raiz | `README.md`, `PROJECT_CONTEXT.md`, `CLAUDE.md`, `MANIFESTO.json`, `INVENTARIO_ESTRUTURAL.md`, `LEIA_PRIMEIRO.md` | `.env.example` e configuração de workspace (PENDENTE, plano-fundacao §7) | Docker/DevOps |

Não existe pasta de pacotes compartilhados nem monorepo com orquestrador; não crie essa estrutura sem decisão registrada. A prospecção é o módulo `prospecting` do backend (ADR-04), não um serviço separado.

## 3. Comandos

**Nenhum comando de projeto existe ainda:** não há `package.json`, `pyproject.toml`, `compose.yml` nem lockfile. A lista oficial de comandos planejados está em [plano-fundacao §5](docs/spec/plano-fundacao.md) e é reproduzida no [README](README.md); só passe a usá-los depois que o script correspondente existir e for executado com sucesso pelo menos uma vez.

Comandos que já fazem sentido hoje, todos de leitura:

- `git status` e `git log --oneline` para conferir o estado do repositório.
- `docker info` para saber se o daemon do Docker Desktop está ligado antes de qualquer tarefa com containers.
- `ollama --version` e, com o servidor ligado, `ollama list` para ver os modelos disponíveis no host.

Não invente aliases, scripts de raiz ou atalhos que não constem do plano. Ao criar um script, use exatamente o nome previsto no plano (`dev`, `build`, `test`, `test:int`, `lint`, `typecheck`, `format:check`, `db:generate`, `db:migrate:dev`, `db:migrate`, `db:seed`).

## 4. Regras inegociáveis

- O backend é a única autoridade sobre transições de `LeadStatus` e `ConversationState`, sobre a decisão `AgentAction` e sobre todo envio de mensagem (ADR-06). O AI Engine apenas classifica e sugere; ele não acessa o banco e não possui endpoint de envio.
- Nenhum envio automático com a conversa em `HUMAN_PENDING`, `HUMAN_ACTIVE`, `AUTOMATION_PAUSED` ou `CLOSED`. O handoff é atômico com a criação de `HumanHandoff` (FR-MSG-003).
- `OPTED_OUT` é terminal; a supressão de contato não tem exclusão e é verificada antes de qualquer envio (FR-COMP-002).
- A IA nunca inventa preço, prazo ou portfólio; proposta exige valor informado por humano (FR-CRM-003) e preço fora do catálogo gera `PRICE_NOT_IN_CATALOG` (FR-AI-003).
- Ausência de site é sinal de score, nunca filtro: empresa com site não é descartada (FR-LEAD-002).
- Testes nunca chamam a Places API real nem enviam mensagem real; a CI nunca chama o Ollama, e a avaliação com o modelo real é manual, contra o Ollama do host.
- Chaves do Google e tokens ficam fora de código, logs e commits; só arquivos `.env.example` entram no Git (FR-INT-002).
- Dados da Places só aparecem em mapa Google com atribuição (FR-PROS-004).
- Nenhum agente altera `docs/contracts/`; pedidos de mudança vão ao Tech Lead.
- Nunca copiar requisitos sociais, KYC ou SOS do Glipy Travel para Fareja.AI.
- Nunca executar migration destrutiva, remover código ou criar commit sem solicitação.

## 5. Orquestração (subagentes)

- **Modelos permitidos:** subagentes usam somente Opus ou Sonnet. Escrever ou alterar código → `model: "opus"`; tarefa somente de leitura (buscar, rastrear, revisar) → `model: "sonnet"`. Passe `model` explicitamente em toda chamada.
- **Modelos proibidos:** Fable e Haiku nunca são usados em delegação, salvo pedido explícito do Victor naquela tarefa.
- **Sem fork:** não use `subagent_type: "fork"`, porque ele herda o modelo principal e ignora o parâmetro `model`.
- **Escopo por pasta:** cada agente escreve apenas nos diretórios atribuídos em plano-fundacao §8; dois agentes nunca editam o mesmo arquivo ao mesmo tempo.
- **Ordem:** siga plano-fundacao §8.6 — Docker/DevOps, Database e Frontend em paralelo; depois Backend e AI Engine; por fim integração e revisão independente por Sonnet em modo somente leitura.
- **Evidência:** todo relatório de subagente cita arquivo e linha, ou a saída real do comando, para cada afirmação sobre o repositório.

## 6. Git

- Branch padrão e única: `main`, com um commit (`Initial commit`) e remoto `origin` no GitHub.
- Em 2026-11-18 somente `README.md` está rastreado; os demais documentos e os logotipos ainda não foram adicionados ao Git.
- Commit, push, criação de branch, rebase ou qualquer reescrita de histórico só acontecem quando o Victor pedir explicitamente.
- Nunca adicione `.env`, `frontend/.env.local`, `ai_engine/.env`, chaves ou dumps de banco; apenas os `.example` correspondentes.
- Convenção de mensagens, estratégia de branches e regras de PR estão PENDENTES até a configuração da CI (plano-fundacao §6).

## 7. Armadilhas do ambiente

- **Windows 11 com PowerShell 5.1:** não há `&&` nem `||`; encadeie com `;` ou `if ($?) { ... }`. O caminho local do repositório pode conter espaços, então use sempre aspas.
- **Codificação:** os documentos do repositório são UTF-8 sem BOM, com quebra de linha LF. No PowerShell 5.1, `Set-Content` grava em ANSI e `Out-File` adiciona BOM; prefira as ferramentas de edição do agente ou passe `-Encoding utf8` explicitamente.
- **Docker Desktop:** cliente e Compose estão instalados, mas o daemon estava desligado na verificação de 2026-11-18. Rode `docker info` antes de concluir que algo falhou por causa do código.
- **Ollama no host:** o cliente está instalado, mas o servidor estava desligado na mesma verificação. Containers alcançam o host por `http://host.docker.internal:11434` (`OLLAMA_BASE_URL`); o projeto não altera configuração global do Windows.
- **Versões locais:** as versões verificadas de Node.js, pnpm, Python, uv, Docker e Ollama estão em plano-fundacao §1. Não suba nem rebaixe versões sem atualizar o plano.
- **Prisma:** a tag `latest` do npm aponta para uma release candidate; instale a versão indicada em plano-fundacao §2.

## 8. Skills e hooks versionados

**PENDENTE:** o repositório não versiona skills, hooks, pasta `.claude/` nem configuração de pre-commit; não há nada para listar até que a fundação técnica introduza algum mecanismo e ele seja registrado aqui.

## 9. Ao terminar

Entregue um relatório curto contendo:

- arquivos criados ou alterados, com caminho completo;
- IDs de requisito (FR/NFR) e de tela (SCR) atendidos;
- contratos afetados — o esperado é nenhum, salvo pedido aprovado pelo Tech Lead;
- testes executados com o resultado real, ou a indicação explícita de que não foram executados e por quê;
- divergências encontradas entre documentação e repositório, riscos e pendências.

Se a mudança altera comportamento descrito em PRD, arquitetura ou design, aponte qual documento precisa ser atualizado; não edite documentos fora do escopo da tarefa.
