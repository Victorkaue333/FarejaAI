# DECISIONS — Fareja.AI

> Registro de decisões de arquitetura (ADR) do Fareja.AI. Status vigente no Índice. Fonte dos requisitos: [rastreabilidade.md](spec/rastreabilidade.md).

> Versão anterior arquivada em [archive/pre-fase-1.1/docs/DECISIONS.md](archive/pre-fase-1.1/docs/DECISIONS.md).

---

## Índice

| ADR | Título | Status |
|---|---|---|
| ADR-01 | Monólito modular NestJS | Aceita (planejamento) |
| ADR-02 | Persistência PostgreSQL e Prisma | Aceita (planejamento) |
| ADR-03 | Runtimes em containers independentes | Aceita (planejamento) |
| ADR-04 | Prospecção integrada ao backend (título anterior: adapter do prospector existente) | Aceita (planejamento), retenção da Places PENDENTE |
| ADR-05 | IA local Ollama com txtai | Aceita (planejamento) |
| ADR-06 | Orquestração determinística do agente | Aceita (planejamento) |
| ADR-07 | Gateway desacoplado de mensageria | Aceita (planejamento) — Baileys em modo simulado; sessão real só com aprovação |
| ADR-08 | Controle de autorização e opt-out | Proposta |
| ADR-09 | Handoff humano obrigatório | Proposta |
| ADR-10 | Design System baseado na marca | Aceita (planejamento) |
| ADR-11 | Templates licenciados e exportáveis | Aceita (planejamento) |
| ADR-12 | Logs, idempotência e eventos | Proposta |
| ADR-13 | Coleta via Google Maps (motor do Garimpo) como fonte opcional | Aceita (planejamento) — decisão do Victor, 2026-11-19, risco assumido; ratificação com Jhonata PENDENTE |

Status possíveis: **Proposta**, **Aceita**, **Substituída** (indica a substituta) e **Rejeitada**. "Aceita (planejamento)" significa aceita por Victor para orientar o plano; a ratificação conjunta com Jhonata continua PENDENTE (CLAUDE.md, "Decisões fixas").

As posições ADR-14 a ADR-80 vêm da estrutura-base (ADR-13 foi a primeira reutilizada, em 2026-11-19) e **não fazem parte do registro vigente** (as segundas ocorrências duplicadas de ADR-49 a ADR-52 foram renumeradas para ADR-77 a ADR-80): estão marcadas PENDENTE, sem decisão, apenas para preservar a numeração. Decisões novas devem reutilizar essas posições, em ordem, quando forem registradas.

Decisões em aberto sem ADR atribuída: workspace na raiz, provedor de identidade, gerador do cliente OpenAPI, embeddings, modelo do Ollama. Ver [plano-fundacao.md](spec/plano-fundacao.md).


## ADR-01 — Monólito modular NestJS

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citação: "O backend será um monólito modular NestJS."


### Contexto

O MVP precisa de autenticação, prospecção, leads, CRM, campanhas, conversas e auditoria com regras transacionais fortes (FSM do funil, handoff atômico). Equipe pequena e repositório sem código: microsserviços multiplicariam deploy, contratos e falhas parciais sem ganho no volume inicial.


### Decisão

Um único processo NestJS em `backend/`, organizado em módulos por domínio (`prospecting`, `leads`, `crm`, `campaigns`, `conversations`, `compliance`, `ai-gateway`, `knowledge`, `notifications`, `analytics`, `auth`, `organizations`, `audit`, `health`). Módulos se comunicam por serviços injetados e eventos internos; o worker BullMQ usa a mesma imagem com outro entrypoint. Estrutura em [plano-fundacao.md](spec/plano-fundacao.md).


### Alternativas consideradas

Microsserviços por domínio (rejeitado: custo operacional e consistência distribuída). Backend Python único junto do AI Engine (rejeitado: stack definida é NestJS e o repositório de referência já usa NestJS 11 + Prisma). Next.js com rotas de API como backend (rejeitado: filas, workers e regras de domínio ficariam acoplados ao frontend).


### Consequências

Fronteiras de módulo precisam de disciplina (sem importar repositório Prisma de outro módulo). Escala horizontal é feita por réplicas do processo e do worker. Extração futura de um módulo exige ADR nova.


## ADR-02 — Persistência PostgreSQL e Prisma

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citações: "PostgreSQL + Prisma" (stack definida, Fase 1) e "contratos tipados, com PostgreSQL, Redis e BullMQ" (Fase 1.1).


### Contexto

Dados relacionais com integridade forte: organizações, leads, histórico de etapas, supressões permanentes, mensagens idempotentes e auditoria. O repositório de referência já usa Prisma 7 com Postgres.


### Decisão

PostgreSQL 17 como banco transacional e Prisma 7.10.1 como ORM e ferramenta de migration. Schema em `database/prisma/schema.prisma`, consumido pelo backend via `prisma.config.ts`. Redis 8 + BullMQ para filas e jobs. Schemas lógicos `core`, `prospecting`, `crm`, `messaging`, `ai`, `studio`, sujeitos a validação de multiSchema. Detalhes em [DATABASE.md](DATABASE.md).


### Alternativas consideradas

Drizzle ou TypeORM (rejeitados: Prisma é a escolha definida e já conhecida no repositório de referência). Prisma 8 (rejeitado por ora: a tag `latest` do npm aponta para release candidate 8.0.0-rc.34). pgvector como índice de IA (adiado: txtai gerencia seus índices; ver ADR-05).


### Consequências

Migrations expand/contract e nunca `reset` fora de banco descartável. Índices do txtai ficam fora do Postgres no MVP. Toda tabela de negócio carrega `organization_id`.


## ADR-03 — Runtimes em containers independentes

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citação: "Containers independentes por processo executável." (Fase 1).


### Contexto

Três runtimes distintos (Node para frontend e backend, Python para IA) mais Postgres, Redis e Ollama, que pode rodar no host Windows com GPU.


### Decisão

Um container por processo executável: `frontend`, `backend`, `worker`, `ai-engine`, `postgres`, `redis` e, opcionalmente, `ollama`. Docker Compose com perfis `core`, `ai` e `ollama`, redes `edge`, `internal` (internal: true) e `ai_egress` (saída do AI Engine para o Ollama do host), volumes nomeados e healthchecks. Ollama no host por padrão via `host.docker.internal:11434`.


### Alternativas consideradas

Container único com supervisor (rejeitado: mistura ciclos de vida e dificulta healthcheck). Ollama sempre em container (rejeitado como padrão: GPU no Windows é mais simples no host).


### Consequências

Somente frontend (3000) e backend (3001) publicados, e apenas em 127.0.0.1. Daemon do Docker estava desligado na auditoria de 2026-11-18; nada foi validado em container.


## ADR-04 — Prospecção integrada ao backend

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citação: "A prospecção será integrada ao backend usando o código existente como referência." Retenção e exibição de dados da Places: PENDENTE de confirmação nos termos vigentes.


### Contexto

O repositório leads-google-automation (MIT, do próprio Victor) já consulta a Places API (New) com grade hexagonal e paginação, mas deduplica por nome+endereço, não pede `places.id`, descarta empresas que têm site e guarda conteúdo do Google sem prazo.


### Decisão

A prospecção é o módulo `prospecting` do backend, com o adaptador `infra/google-places`. O código de referência é portado como lógica (grade, paginação, regras de score), não como serviço externo nem cópia integral. Mudanças obrigatórias: `place_id` como chave, field mask por etapa (busca barata, Place Details só para selecionados), estimativa e teto de custo antes de executar, ausência de site como sinal e conteúdo do Google com `expires_at`.


### Alternativas consideradas

Rota `/prospecting` no AI Engine reaproveitando o Python (rejeitada: mistura IA com cobrança e persistência). Serviço Python separado com `PROSPECTING_BASE_URL` (rejeitado: mais um container sem necessidade).


### Consequências

Lógica Python é reescrita em TypeScript com as fixtures golden convertidas para JSON. A variável `PROSPECTING_BASE_URL` deixa de existir. Schema de `companies` e `lead_sources` só é migrado depois da confirmação dos termos da Places.

**Complemento (2026-11-18, decisão do Victor na Fase 1.3):** conteúdo da Places (nome, endereço, telefone, site, nota) expira em `PLACES_CONTENT_TTL_HOURS` (padrão 24h) e é apagado; `place_id`, deduplicação e todos os dados do CRM permanecem. Depois que o dado da Google expira, o lead é identificado pelo **contato da conversa** (nome e número usados pelo próprio cliente no canal, dado próprio de contato direto), como num contato de WhatsApp, junto com o histórico da conversa. Lead sem conversa e com dado vencido aparece como "empresa sem identificação (dados da Google expiraram)", sem inventar nome. Não há botão de reconsulta paga à Google só para exibir o nome.

**Complemento 2 (2026-11-18, Victor):** (1) o número do contato só vira dado próprio do CRM depois que o cliente **responde** na conversa; sem resposta, o número copiado da Google expira junto com os dados da Google. (2) O nome do lead passa a ser o **nome confirmado por um humano**; o nome do WhatsApp do contato é sugestão. Quando o nome do WhatsApp for suspeito (ex.: "Deus é bom", "Eu e amor", só emojis) ou divergir do nome da empresa, o sistema marca "nome a confirmar" e notifica o usuário para decidir. Títulos de oportunidade e proposta não usam conteúdo da Google.


## ADR-05 — IA local Ollama com txtai

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citação: "O AI Engine será FastAPI com Ollama e txtai como biblioteca versionada."


### Contexto

O agente comercial precisa classificar intenção e objeções em português, sugerir respostas com base em playbooks autorizados e ser avaliado por simulação, sem enviar dados de conversa a provedores externos.


### Decisão

Serviço `ai_engine/` em Python 3.13 + FastAPI, sem estado de negócio e sem acesso ao banco. Ollama local acessado diretamente pela API HTTP do Ollama (httpx; sem litellm, decisão da implementação na Fase 1.2: menos dependências e nenhum tráfego externo). Chat `qwen3:8b` e embeddings `bge-m3` já instalados no host (escolha final em avaliação). txtai 9.14.0 (sem extras) como biblioteca, com adaptadores próprios e índice persistido no volume `txtai_indexes`. Contrato em [openapi.ai-engine.v1.yaml](contracts/openapi.ai-engine.v1.yaml).


### Alternativas consideradas

API embutida do txtai como serviço (rejeitada: schemas genéricos e sem a lógica de playbook). Copiar código-fonte do txtai (rejeitado: dependência fixada é mais segura). Versão 9.15.0 do clone local (rejeitada: não publicada no PyPI). OpenAI, Gemini e outros LLMs em nuvem (proibidos por decisão do Victor em 2026-11-18: IA local é premissa do produto). litellm (rejeitado na implementação: puxaria llama-cpp/litert e faz chamadas externas de mapa de custos). Nenhuma chave de provedor em nuvem é configurada.


### Consequências

Escolha de embeddings depende de spike (txtai mínimo com embeddings do Ollama × instalação CPU com modelo pré-baixado). Modelo do Ollama é escolhido por avaliação em cenários pt-BR. CI nunca chama Ollama.


## ADR-06 — Orquestração determinística do agente

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citações: "O backend terá autoridade sobre as transições do funil e o envio de mensagens." e "Nenhum agente de IA poderá enviar mensagens diretamente."


### Contexto

Modelos de linguagem erram; envio indevido, preço inventado ou resposta após handoff geram dano comercial e jurídico.


### Decisão

O backend decide `AgentAction` (`RESPOND`, `WAIT`, `HANDOFF`, `STOP`) por regras determinísticas em ordem fixa, descritas em [contracts/README.md](contracts/README.md). O AI Engine só devolve `AIClassification` e `SuggestedReply`; o backend pode rebaixar a recomendação, nunca promovê-la. Transições de `LeadStatus` e `ConversationState` são exclusivas do backend.


### Alternativas consideradas

Agente autônomo com ferramentas de envio (rejeitado pela citação acima). Aprovação humana de toda mensagem sem motor de regras (mantida como modo padrão até a organização habilitar resposta automática).


### Consequências

O AI Engine não tem endpoint de envio. Cada regra do motor tem teste unitário (T-MSG-004). Falha ou resposta inválida da IA resulta em `HANDOFF`.


## ADR-07 — Gateway desacoplado de mensageria

**Status:** Aceita para planejamento — 2026-11-18, por Victor (briefing do Agente G: "Criar um gateway de mensageria independente" com Baileys, "em modo simulado até que o orquestrador aprove"). Ratificação conjunta com Jhonata: PENDENTE.


### Contexto

O canal comercial pretendido é WhatsApp. O repositório de referência usa Evolution API, que pode operar sobre Baileys, biblioteca não oficial sujeita a bloqueio de número.


### Decisão

Gateway WhatsApp independente em `backend/gateways/whatsapp/` (pacote e processo próprios), com contrato `MessagingProvider` e adaptador Baileys. Padrão `MESSAGING_MODE=simulated`, em que o envio real é impossível. Eventos normalizados vão ao backend por fila; envio só com autorização assinada pelo backend e nova verificação de política (opt-out, handoff), falhando fechado. O gateway não chama a IA nem decide nada comercial. Sessão real exige aprovação explícita do Victor.


### Alternativas consideradas

Evolution API com Baileys (barato, não oficial). WhatsApp Cloud API oficial (custo por conversa, exige verificação de empresa). Somente interface e simulador no MVP técnico.


### Consequências

Até a decisão nenhum envio real é implementado. FR-INT-001 e FR-MSG-002 ficam com rota de webhook PENDENTE.


## ADR-08 — Controle de autorização e opt-out

**Status:** Proposta — aguardando decisão de Victor e Jhonata.


### Contexto

Contato comercial com empresas encontradas em fontes públicas exige base legal (LGPD), registro de evidência e respeito permanente a opt-out.


### Decisão

Proposta: `CONTACT_ALLOWED` só com `core.contact_permissions` registrada; `core.contact_suppressions` sem exclusão, consultada antes de cada envio; opt-out detectado pela IA vira `STOP` e supressão na mesma transação.


### Alternativas consideradas

Lista de bloqueio só no frontend (rejeitada: política deve estar no backend). Supressão temporária (rejeitada: opt-out é permanente).


### Consequências

Requer parecer sobre base legal para contato com PJ/MEI. Testes FR-COMP-001 e FR-COMP-002 são bloqueantes para qualquer envio.


## ADR-09 — Handoff humano obrigatório

**Status:** Proposta — aguardando decisão de Victor e Jhonata.


### Contexto

Pedidos de humano, intenção de compra e baixa confiança da IA precisam chegar ao vendedor sem respostas automáticas posteriores.


### Decisão

Proposta: criação de `HumanHandoff` atômica com a mudança da conversa para `HUMAN_PENDING`; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio automático; devolução à IA só por ação explícita e auditada do vendedor.


### Alternativas consideradas

Handoff apenas como notificação, sem bloqueio de estado (rejeitada: permite resposta da IA após o pedido).


### Consequências

Teste ponta a ponta "nenhuma resposta automática após handoff" é critério de aceite do MVP (FR-MSG-003).


## ADR-10 — Design System baseado na marca

**Status:** Aceita para planejamento — 2026-11-18, por Victor (instrução da Fase 1.1). Ratificação conjunta com Jhonata: PENDENTE. Citação: "Utilize a identidade Fareja.AI já aprovada." com paleta, temas e fontes Sora e Inter.


### Contexto

Marca aprovada com logotipos em `frontend/public/` e paleta Tecnologia e Energia; interface densa de dashboard com tema claro e escuro.


### Decisão

Tokens semânticos em `frontend/src/styles/tokens.css` derivados da paleta #1A1F2B, #264653, #2A9D8F, #E9C46A, #F4A261, #FAF3E0; superfície clara #FFFFFF e escura próxima de #262626; Sora para títulos e Inter para dados; componentes shadcn/ui sobre Tailwind. Detalhes em [DESIGN.md](DESIGN.md).


### Alternativas consideradas

Biblioteca de componentes pronta com tema próprio (rejeitada: perde a identidade). Nova identidade visual (proibida: marca já aprovada).


### Consequências

Nenhum hex direto em componente. Pares de contraste AA precisam ser verificados antes de congelar os tokens.


## ADR-11 — Templates licenciados e exportáveis

**Status:** Aceita (planejamento) — aprovada por Victor em 2026-11-18 como base da arquitetura do editor do Studio ([wireframe](reports/fase-1.4/studio/wireframe-studio.md), decisão D10); ratificação com Jhonata PENDENTE.


### Contexto

O Website Studio (Pós-MVP) instancia sites para clientes. Clonar sites de terceiros ou recuperar código via HTTrack não é permitido.


### Decisão

Proposta: catálogo apenas de templates próprios ou licenciados, com manifesto versionado e exportação de código que o prestador possa manter.


### Alternativas consideradas

Importar templates Framer ou HTML capturado (rejeitada por direitos autorais).


### Consequências

FR-STUDIO-001 fica fora do MVP; contratos serão definidos em fase própria.


## ADR-12 — Logs, idempotência e eventos

**Status:** Proposta — aguardando decisão de Victor e Jhonata.


### Contexto

Jobs, webhooks e envios podem ser repetidos; métricas precisam vir de eventos reais; logs não podem vazar PII nem segredos.


### Decisão

Proposta: `Idempotency-Key` em comandos com efeito externo; outbox `core.domain_events`; `X-Request-ID` propagado entre frontend, backend, worker e AI Engine; logs estruturados sem PII; `core.audit_log` para ações sensíveis.


### Alternativas consideradas

Eventos apenas em memória (rejeitada: perde eventos em falha). Ferramenta externa de observabilidade desde o início (adiada).


### Consequências

FR-EVT-001 e FR-ANALYTICS-001 dependem desta decisão. Ferramenta de observabilidade é PENDENTE.


## ADR-13 — Coleta via Google Maps (motor do Garimpo) como fonte opcional

**Status:** Aceita para planejamento — 2026-11-19, por Victor (dono), com o risco assumido por ele. Ratificação conjunta com Jhonata: PENDENTE. A Places API oficial (ADR-04) continua sendo o alvo de produto.


### Contexto

A Places API é paga e o OpenStreetMap (FR-PROS-007) não traz nota, avaliações nem telefone de muitas empresas. O projeto Garimpo vendoriza o google-maps-scraper-kit (MIT, de Mahan; commit `15dd80b`), que coleta do Google Maps com um Chrome sem janela e expõe uma API de jobs (desenho herdado do gosom/google-maps-scraper). Essa coleta é automatizada e **não oficial**: pode violar os termos de serviço do Google e o IP pode ser bloqueado.


### Decisão

Importar do Garimpo **só o motor de coleta** e as ideias visuais do radar, como fonte opcional `PLACES_PROVIDER=maps_scraper` (FR-PROS-008):

- O motor fica no serviço local `backend/gateways/maps-scraper`, fora do backend, como o gateway do WhatsApp (ADR-07).
  - Só a API de jobs fica ligada, com token interno obrigatório.
  - A porta fica só em localhost ou na rede interna. A imagem Docker sai no perfil `scraper`.
- O conteúdo coletado segue a **mesma retenção do conteúdo Google**. Ele não é tratado como dado próprio; o `place_id` persiste.
- O volume é contido por configuração. Os padrões são conservadores:
  - 6 buscas por dia por organização;
  - 40 resultados por busca;
  - 5 minutos entre buscas, uma busca por vez;
  - modo bairro a bairro desligado.
- Ao primeiro captcha ou bloqueio, a busca para e as novas buscas ficam pausadas por algumas horas.
- A UI avisa: "Fonte: Google Maps (coleta automatizada, não oficial) — use com moderação; pode violar os termos do Google".


### Alternativas consideradas

- **Trazer o Garimpo inteiro.** Rejeitada:
  - o sonar, as mensagens e a fila de disparo duplicam campanhas e conversas, que têm consentimento e handoff;
  - o WhatsApp do Garimpo (gowa/Evolution) conflita com o ADR-07;
  - o `claude`/diag_ai é LLM em nuvem, proibido pelo ADR-05;
  - a atualização via git pull e a publicação rsync ficam fora do controle de versão do Fareja.
- **Só Places API ou OSM.** Mantidas como padrão. Esta fonte é opcional e precisa ser ligada no `.env`.


### Consequências

- Risco jurídico e operacional assumido pelo dono: possível violação dos termos do Google e bloqueio de IP.
- Nenhum teste faz scraping real.
- Alterações no motor são registradas no `NOTICE` do serviço.
- Aumentar os limites exige nova decisão explícita.
- Se a ratificação com Jhonata recusar a fonte, basta voltar `PLACES_PROVIDER` para `google`/`osm`: os dados coletados já vencem pela retenção.

## ADR-14 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-14):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-14, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-14, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-14, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-14, consequências: sem conteúdo.


## ADR-15 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-15):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-15, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-15, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-15, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-15, consequências: sem conteúdo.


## ADR-16 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-16):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-16, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-16, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-16, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-16, consequências: sem conteúdo.


## ADR-17 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-17):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-17, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-17, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-17, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-17, consequências: sem conteúdo.


## ADR-18 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-18):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-18, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-18, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-18, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-18, consequências: sem conteúdo.


## ADR-19 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-19):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-19, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-19, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-19, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-19, consequências: sem conteúdo.


## ADR-20 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-20):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-20, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-20, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-20, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-20, consequências: sem conteúdo.


## ADR-21 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-21):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-21, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-21, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-21, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-21, consequências: sem conteúdo.


## ADR-22 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-22):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-22, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-22, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-22, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-22, consequências: sem conteúdo.


## ADR-23 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-23):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-23, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-23, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-23, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-23, consequências: sem conteúdo.


## ADR-24 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-24):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-24, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-24, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-24, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-24, consequências: sem conteúdo.


## ADR-25 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-25):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-25, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-25, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-25, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-25, consequências: sem conteúdo.


## ADR-26 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-26):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-26, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-26, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-26, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-26, consequências: sem conteúdo.


## ADR-27 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-27):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-27, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-27, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-27, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-27, consequências: sem conteúdo.


## ADR-28 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-28):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-28, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-28, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-28, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-28, consequências: sem conteúdo.


## ADR-29 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-29):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-29, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-29, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-29, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-29, consequências: sem conteúdo.


## ADR-30 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-30):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-30, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-30, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-30, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-30, consequências: sem conteúdo.


## ADR-31 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-31):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-31, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-31, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-31, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-31, consequências: sem conteúdo.


## ADR-32 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-32):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-32, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-32, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-32, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-32, consequências: sem conteúdo.


## ADR-33 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-33):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-33, contexto: sem conteúdo.


### Opções

PENDENTE — ADR-33, opções: sem conteúdo.


### Decisão provisória

PENDENTE — ADR-33, decisão provisória: sem conteúdo.


### Consequências

PENDENTE — ADR-33, consequências: sem conteúdo.


## ADR-34 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-34):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-34, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-34, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-34, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-34, consequências: sem conteúdo.


## ADR-35 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-35):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-35, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-35, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-35, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-35, consequências: sem conteúdo.


## ADR-36 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-36):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-36, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-36, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-36, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-36, consequências: sem conteúdo.


## ADR-37 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-37):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-37, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-37, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-37, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-37, consequências: sem conteúdo.


## ADR-38 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-38):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-38, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-38, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-38, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-38, consequências: sem conteúdo.


## ADR-39 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-39):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-39, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-39, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-39, consequências: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-39, alternativas consideradas: sem conteúdo.


## ADR-40 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-40):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-40, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-40, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-40, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-40, alternativas descartadas: sem conteúdo.


## ADR-41 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-41):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-41, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-41, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-41, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-41, alternativas descartadas: sem conteúdo.


## ADR-42 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-42):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-42, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-42, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-42, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-42, alternativas descartadas: sem conteúdo.


## ADR-43 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-43):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-43, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-43, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-43, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-43, alternativas descartadas: sem conteúdo.


## ADR-44 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-44):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-44, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-44, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-44, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-44, alternativas descartadas: sem conteúdo.


## ADR-45 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-45):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-45, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-45, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-45, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-45, alternativas descartadas: sem conteúdo.


## ADR-46 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-46):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-46, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-46, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-46, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-46, alternativas recusadas: sem conteúdo.


## ADR-47 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-47):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-47, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-47, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-47, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-47, alternativas recusadas: sem conteúdo.


## ADR-48 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-48):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-48, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-48, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-48, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-48, alternativas recusadas: sem conteúdo.


## ADR-49 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-49):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-49, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-49, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-49, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-49, alternativas recusadas: sem conteúdo.


## ADR-50 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-50):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-50, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-50, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-50, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-50, alternativas recusadas: sem conteúdo.


## ADR-51 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-51):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-51, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-51, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-51, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-51, alternativas recusadas: sem conteúdo.


## ADR-52 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-52):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-52, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-52, decisão: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-52, alternativas descartadas: sem conteúdo.


### Consequências

PENDENTE — ADR-52, consequências: sem conteúdo.


## ADR-53 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-53):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-53, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-53, decisão: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-53, alternativas descartadas: sem conteúdo.


### Consequências

PENDENTE — ADR-53, consequências: sem conteúdo.


## ADR-77 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-77):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-77, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-77, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-77, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-77, alternativas recusadas: sem conteúdo.


## ADR-78 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-78):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-78, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-78, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-78, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-78, alternativas recusadas: sem conteúdo.


## ADR-79 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-79):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-79, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-79, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-79, consequências: sem conteúdo.


## ADR-80 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-80):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-80, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-80, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-80, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-80, alternativas recusadas: sem conteúdo.


## ADR-54 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-54):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-54, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-54, decisão: sem conteúdo.


### Alternativas consideradas

PENDENTE — ADR-54, alternativas consideradas: sem conteúdo.


### Consequências

PENDENTE — ADR-54, consequências: sem conteúdo.


### Pendência declarada

PENDENTE — ADR-54, pendência declarada: sem conteúdo.


## ADR-55 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-55):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-55, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-55, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-55, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-55, alternativas recusadas: sem conteúdo.


### Extensão registrada

PENDENTE — ADR-55, extensão registrada: sem conteúdo.


### Emenda registrada

PENDENTE — ADR-55, emenda registrada: sem conteúdo.


## ADR-56 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-56):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-56, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-56, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-56, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-56, alternativas recusadas: sem conteúdo.


## ADR-57 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-57):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-57, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-57, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-57, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-57, alternativas descartadas: sem conteúdo.


## ADR-58 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-58):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-58, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-58, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-58, consequências: sem conteúdo.


### Alternativas descartadas

PENDENTE — ADR-58, alternativas descartadas: sem conteúdo.


## ADR-59 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-59):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-59, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-59, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-59, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-59, alternativas recusadas: sem conteúdo.


## ADR-60 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-60):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-60, contexto: sem conteúdo.


### O que foi medido antes de decidir

PENDENTE — ADR-60, o que foi medido antes de decidir: sem conteúdo.


### Decisão

PENDENTE — ADR-60, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-60, consequências: sem conteúdo.


### O que esta decisão NÃO resolve, e fica registrado

PENDENTE — ADR-60, o que esta decisão não resolve, e fica registrado: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-60, alternativas recusadas: sem conteúdo.


## ADR-61 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-61):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-61, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-61, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-61, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-61, alternativas recusadas: sem conteúdo.


## ADR-62 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-62):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-62, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-62, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-62, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-62, alternativas recusadas: sem conteúdo.


## ADR-63 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-63):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-63, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-63, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-63, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-63, alternativas recusadas: sem conteúdo.


## ADR-64 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-64):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-64, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-64, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-64, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-64, alternativas recusadas: sem conteúdo.


## ADR-65 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-65):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-65, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-65, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-65, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-65, alternativas recusadas: sem conteúdo.


## ADR-66 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-66):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-66, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-66, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-66, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-66, alternativas recusadas: sem conteúdo.


## ADR-67 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-67):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-67, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-67, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-67, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-67, alternativas recusadas: sem conteúdo.


## ADR-68 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-68):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-68, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-68, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-68, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-68, alternativas recusadas: sem conteúdo.


## ADR-69 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-69):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-69, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-69, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-69, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-69, alternativas recusadas: sem conteúdo.


## ADR-70 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-70):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-70, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-70, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-70, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-70, alternativas recusadas: sem conteúdo.


## ADR-71 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-71):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-71, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-71, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-71, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-71, alternativas recusadas: sem conteúdo.


## ADR-72 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-72):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-72, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-72, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-72, consequências: sem conteúdo.


### Alternativas recusadas

PENDENTE — ADR-72, alternativas recusadas: sem conteúdo.


## ADR-73 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-73):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-73, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-73, decisão: sem conteúdo.


### Consequências

PENDENTE — ADR-73, consequências: sem conteúdo.


## ADR-74 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-74):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-74, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-74, decisão: sem conteúdo.


### Alternativas rejeitadas

PENDENTE — ADR-74, alternativas rejeitadas: sem conteúdo.


### Consequências

PENDENTE — ADR-74, consequências: sem conteúdo.


## ADR-75 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-75):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-75, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-75, decisão: sem conteúdo.


### Alternativas rejeitadas

PENDENTE — ADR-75, alternativas rejeitadas: sem conteúdo.


### Consequências

PENDENTE — ADR-75, consequências: sem conteúdo.


## ADR-76 — Posição herdada: decisão a reavaliar

**PENDENTE (ADR-76):** posição legada sem decisão do Fareja.AI; numeração reservada.


### Contexto

PENDENTE — ADR-76, contexto: sem conteúdo.


### Decisão

PENDENTE — ADR-76, decisão: sem conteúdo.


### Justificativa

PENDENTE — ADR-76, justificativa: sem conteúdo.


### Consequências

PENDENTE — ADR-76, consequências: sem conteúdo.
