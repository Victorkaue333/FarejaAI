# ARCHITECTURE — Fareja.AI

> Arquitetura-alvo da Fareja.AI. **Nada está implementado:** as pastas `backend/`, `ai_engine/`, `database/` e `docker/` estão vazias em 2026-11-18. Versões, estrutura interna das pastas, portas e volumes estão detalhados em [spec/plano-fundacao.md](spec/plano-fundacao.md); tipos e rotas em [contracts/README.md](contracts/README.md).

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/docs/ARCHITECTURE.md](archive/pre-fase-1.1/docs/ARCHITECTURE.md).

---

## Visão geral

A Fareja.AI é um **monólito modular NestJS** (ADR-01) cercado por runtimes independentes em containers (ADR-03): um frontend Next.js que fala apenas com o backend, um processo `worker` que consome filas BullMQ no Redis, PostgreSQL acessado via Prisma (ADR-02) e um **AI Engine FastAPI** interno que usa Ollama no host e txtai como biblioteca (ADR-05). A prospecção é o módulo `prospecting` do próprio backend, que chama a Google Places API (New) diretamente (ADR-04).

O princípio que organiza todo o desenho é a **autoridade do backend** (ADR-06): somente ele muda `LeadStatus` e `ConversationState`, decide `AgentAction` e envia mensagens. O AI Engine não tem acesso ao banco, não conhece o canal de mensagens e não possui rota de envio; suas saídas são insumos que o backend pode rebaixar, nunca promover.

## Diagrama de componentes

```mermaid
flowchart LR
  U((Usuário)) --> FE

  subgraph edge["rede edge"]
    FE["Frontend Next.js :3000"]
    BE["Backend NestJS :3001<br/>módulos: auth, organizations, prospecting,<br/>leads, compliance, crm, campaigns,<br/>conversations, ai-gateway, knowledge,<br/>notifications, analytics"]
  end

  subgraph internal["rede internal (internal: true)"]
    PG[("PostgreSQL")]
    RD[("Redis / BullMQ")]
    WK["Worker (mesma imagem do backend)"]
    AI["AI Engine FastAPI :8000<br/>txtai como biblioteca"]
    VOL[("volume txtai_indexes")]
  end

  FE -->|"HTTP /v1"| BE
  FE -->|"Maps JavaScript API (chave do navegador)"| GM["Google Maps JS"]
  BE --> PG
  BE --> RD
  RD --> WK
  WK --> PG
  BE -->|"Bearer AI_INTERNAL_TOKEN"| AI
  AI --> VOL
  AI -->|"host.docker.internal:11434"| OL["Ollama no host"]
  BE -->|"chave do servidor, field mask"| GP["Google Places API (New)"]
  BE -.->|"PENDENTE, ADR-07"| GW["Gateway de mensageria"]
```

O backend participa de `edge` e `internal`; o frontend só da `edge`; o worker entra em `edge` quando executa jobs da Places; o AI Engine fica em `internal` e em `ai_egress`, bridge sem porta publicada usada para alcançar o Ollama do host. Somente as portas 3000 e 3001 são publicadas, e apenas em `127.0.0.1`. O Ollama roda no Windows por padrão; um perfil opcional de compose o coloca em container na rede `internal`.

## Camadas e responsabilidades

| Componente | Responsabilidade | Pasta | Não faz |
|---|---|---|---|
| Frontend | Telas SCR-001 a SCR-071, mapa de prospecção, formulários e tabelas; consome só a API `/v1` | `frontend/` | Não chama a Places API nem o AI Engine; não guarda segredo |
| Backend — `auth`, `organizations`, `users`, `audit` | Sessão, organização, convites, RBAC, isolamento por `organization_id` e auditoria | `backend/src/modules/` | Provedor de identidade ainda PENDENTE |
| Backend — `prospecting` | Estimativa de custo, execução de busca em job, proveniência, Place Details sob demanda, verificação HTTP do site com proteção contra SSRF | `backend/src/modules/prospecting`, `backend/src/infra/google-places` | Não descarta empresa por ter site |
| Backend — `leads`, `compliance`, `crm`, `campaigns` | Importação sem duplicata, score, FSM de `LeadStatus`, permissões e supressões, funil, propostas, campanhas com aprovação | `backend/src/modules/` | Não preenche preço por IA |
| Backend — `conversations`, `notifications` | Inbox, ingestão idempotente, handoff atômico, motor `AgentAction`, envio pela política, notificações in-app | `backend/src/modules/` | Não envia nada fora de `AI_ACTIVE` |
| Backend — `ai-gateway`, `knowledge` | Cliente do AI Engine, documentos e playbooks versionados | `backend/src/modules/` | Não repassa URL de provedor vinda do cliente |
| Backend — `analytics`, `health` | Métricas derivadas de eventos; `GET /v1/health` | `backend/src/modules/` | Não exibe métrica fictícia |
| Worker | Jobs BullMQ: busca na Places, agendamento de campanha, expiração de dados, outbox de eventos | `backend/` (entrypoint próprio) | Jobs são idempotentes; reprocessar não duplica efeito |
| AI Engine | `classify`, `suggest-reply`, indexação de conhecimento, simulação; sem estado de negócio | `ai_engine/` | Não acessa banco; não tem endpoint de envio |
| PostgreSQL | Fonte da verdade transacional, schemas `core`, `prospecting`, `crm`, `messaging`, `ai` | `database/` (schema e migrations) | — |
| Redis | Filas BullMQ com persistência AOF | `docker/` | Não guarda dado de negócio permanente |

### Canais de distribuição

- **Aplicação web:** o único canal de uso no MVP é o navegador, em desktop, tablet ou celular (NFR-001). Não há aplicativo móvel nativo nem extensão.
- **Ambiente local:** frontend em `http://127.0.0.1:3000` e backend em `http://127.0.0.1:3001`; ambiente público e domínio estão PENDENTES (ver [DEPLOY.md](DEPLOY.md)).
- **Contato com leads:** mensagens saem apenas pelo gateway de mensageria, ainda sem provedor decidido (ADR-07). Até a decisão, o MVP técnico entrega a interface sem envio real.
- **Alertas à equipe:** notificações in-app no MVP (FR-NOTIF-001); e-mail e push ficam para depois (FR-NOTIF-002, Pós-MVP).

## Integrações externas

| Integração | Quem chama | Credencial | Regras |
|---|---|---|---|
| Google Places API (New) | backend (`infra/google-places`) e worker | `GOOGLE_PLACES_API_KEY`, restrita por IP | Field mask por etapa: busca com campos baratos, Place Details só para selecionados; teto por busca e por dia; `place_id` como chave de deduplicação; demais campos com `expires_at` |
| Google Maps JavaScript API | navegador | `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, restrita por referrer, e `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` | Resultados da Places exibidos apenas em mapa Google, com atribuição |
| Ollama | AI Engine | nenhuma; acesso só pela rede interna ou pelo host | `OLLAMA_BASE_URL` vem do ambiente, nunca do cliente; modelo PENDENTE de avaliação |
| txtai | AI Engine, como biblioteca Python fixada | — | Índices persistidos no volume `txtai_indexes`; estratégia de embeddings decidida por spike |
| Gateway de mensageria | backend | PENDENTE | Provedor em aberto (ADR-07): API oficial do WhatsApp, biblioteca não oficial ou só interface |
| leads-google-automation | ninguém em tempo de execução | — | Apenas referência de código para portar grade, paginação e regras de score |

## Decisões-chave

| ADR | Tema | Status |
|---|---|---|
| ADR-01 | Monólito modular NestJS | Aceita para planejamento |
| ADR-02 | PostgreSQL com Prisma | Aceita para planejamento |
| ADR-03 | Containers independentes por runtime | Aceita para planejamento |
| ADR-04 | Prospecção como módulo `prospecting` do backend, com o leads-google-automation como referência | Aceita para planejamento; retenção da Places PENDENTE |
| ADR-05 | AI Engine FastAPI com Ollama e txtai como biblioteca | Aceita para planejamento |
| ADR-06 | Backend com autoridade sobre funil e envio | Aceita para planejamento |
| ADR-07 | Gateway de mensageria | Proposta |
| ADR-08 | Autorização de contato e opt-out | Proposta |
| ADR-09 | Handoff humano obrigatório | Proposta |
| ADR-10 | Design System a partir da marca aprovada | Aceita para planejamento |
| ADR-11 | Templates licenciados e exportáveis | Proposta |
| ADR-12 | Logs, idempotência e eventos | Proposta |

As decisões aceitas foram registradas por Victor em 2026-11-18; a ratificação conjunta com Jhonata ainda está pendente. Contexto, alternativas e consequências de cada uma estão em [DECISIONS.md](DECISIONS.md).

## Estratégia de escala

- **Começar com um processo de API e um worker.** O monólito modular evita latência de rede entre módulos; os limites entre módulos são mantidos por interfaces internas para que uma extração futura seja possível.
- **Escalar primeiro o worker:** buscas na Places e envios de campanha são assíncronos e limitados por taxa, então mais réplicas do worker aumentam vazão sem mexer na API.
- **AI Engine sem estado:** pode ganhar réplicas, mas o gargalo real é a máquina que roda o Ollama; filas e handoff por indisponibilidade absorvem picos.
- **Banco único:** um PostgreSQL com schemas lógicos; réplica de leitura só depois de medir carga.
- **Metas de desempenho** (P95 de rotas e latência de inferência) serão fixadas após a primeira linha de base, conforme NFR-002.

### Evolução planejada: MVP → automação → Studio

1. **MVP:** prospecção com teto de custo, leads, compliance, CRM, campanhas com aprovação humana, inbox com sugestão de IA e handoff. Resposta automática desligada por padrão; envio real só depois da decisão do canal (ADR-07).
2. **Automação:** com o canal definido e métricas de qualidade da IA estáveis no simulador, a organização pode habilitar resposta automática — ainda sujeita ao motor `AgentAction`, que rebaixa para espera ou handoff sempre que houver dúvida. Notificação por e-mail e push é Pós-MVP, sem fase atribuída na matriz.
3. **Website Studio:** instanciação de templates próprios ou licenciados por cliente ganho, com preview e exportação de código (FR-STUDIO-001, Pós-MVP; ADR-11 em proposta). Contratos e telas serão detalhados quando a fase começar.
