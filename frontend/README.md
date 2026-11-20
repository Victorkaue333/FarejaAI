# Frontend — Fareja.AI

Interface web do Fareja.AI (prospecção B2B, CRM, conversas assistidas por IA local e Studio de sites). É um app **Next.js 16 (App Router)** que conversa **somente com o backend NestJS** (`/v1`, contrato em `docs/contracts/openapi.backend.v1.yaml`). Ele nunca fala direto com AI Engine, banco, Redis, Ollama ou gateway de WhatsApp.

> Convenção deste documento: caminhos são relativos a `frontend/` salvo indicação. Itens marcados **(incerto)** não foram confirmados no código.

<!-- atalhos-raiz -->

## ⚡ Atalhos da raiz

Da raiz do repositório (o `package.json` da raiz só tem atalhos; lista completa no [README principal](../README.md#raiz-orquestração)):

| Comando                                | O que faz                                 |
| -------------------------------------- | ----------------------------------------- |
| `pnpm run dev`                         | Frontend em watch → http://localhost:3100 |
| `pnpm run build:frontend`              | Build de produção                         |
| `pnpm run test:frontend`               | Testes (Vitest)                           |
| `pnpm run lint` · `pnpm run typecheck` | Qualidade de todas as partes              |

## Sumário

1. [O que é e stack](#1-o-que-é-e-stack)
2. [Arquitetura de pastas e camadas](#2-arquitetura-de-pastas-e-camadas)
3. [Fluxo de dados](#3-fluxo-de-dados)
4. [Autenticação e sessão](#4-autenticação-e-sessão)
5. [Fluxo por tela](#5-fluxo-por-tela)
6. [Design System, tema e acessibilidade](#6-design-system-tema-e-acessibilidade)
7. [Como conversa com o resto do sistema](#7-como-conversa-com-o-resto-do-sistema)
8. [Comandos, testes e troubleshooting](#8-comandos-testes-e-troubleshooting)

---

## 1. O que é e stack

Versões exatas (de `package.json`):

| Área               | Tecnologia                                                                                                   | Versão                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| Framework          | Next.js (App Router, `output: 'standalone'`)                                                                 | 16.4.6                              |
| UI                 | React / React DOM                                                                                            | 19.3.1                              |
| Linguagem          | TypeScript (strict)                                                                                          | 6.0.3                               |
| Estilo             | Tailwind CSS (+ `@tailwindcss/postcss`)                                                                      | 4.3.5                               |
| Componentes        | shadcn/ui (estilo `new-york`) sobre `radix-ui`, `class-variance-authority`, `tailwind-merge`, `lucide-react` | radix-ui 1.8.1, lucide-react 1.73.0 |
| Estado de servidor | TanStack Query                                                                                               | 5.107.1                             |
| Tabelas            | TanStack Table                                                                                               | 9.3.1                               |
| Formulários        | React Hook Form + `@hookform/resolvers` + Zod                                                                | 7.92.0 / 7.0.6 / 4.6.7              |
| Animação           | Motion                                                                                                       | 14.14.0                             |
| Mapa               | `@vis.gl/react-google-maps` + `@googlemaps/markerclusterer`                                                  | 1.10.2 / 2.6.2                      |
| Mapa aberto (OSM)  | `leaflet` + `react-leaflet` (tiles OpenStreetMap)                                                            | 1.9.4 / 5.0.0                       |
| Testes             | Vitest + Testing Library + jsdom                                                                             | 5.1.0 / 16.3.3 / 31.0.1             |
| Lint/format        | ESLint 10.14.0, Prettier 3.10.1                                                                              | —                                   |

Requisitos: Node `>=26`, `pnpm@11.3.0` (`engines` e `packageManager`).

Seis telas principais (`src/components/app/nav-items.ts`): Dashboard, Prospecção, Conversas, CRM, Agente IA, Studio, mais a página de Login. `/` redireciona para `/dashboard` (`next.config.ts`).

---

## 2. Arquitetura de pastas e camadas

```text
src/
  app/            rotas finas (App Router): só metadata + <XPage />
    (app)/        grupo autenticado, layout = AppShell (sidebar + header)
    (auth)/login  página de login
  ui/pages/<Tela>/<Tela>Page.tsx (+ sections/)   composição da tela
  features/<feature>/
    api/          chamadas por feature (real via apiFetch OU mock em memória)
    hooks/        useQuery / useMutation (TanStack Query) + query keys
    mocks/        dados fictícios
    schemas/      Zod de formulários
    components/   componentes específicos da feature
    lib/          regras puras (ex.: lead-fsm, eligibility, decision)
  lib/api/        client.ts, errors.ts, adapters.ts, contracts.ts, provisional.ts, mock.ts, pending.ts, __fixtures__/live/
  lib/            env.ts, format.ts, labels.ts, utils.ts
  components/
    app/          peças do app (AppShell, DataTable, KpiCard, states, theme, providers…)
    ui/           primitivas shadcn/Radix
  styles/tokens.css   único arquivo com valores de cor
```

Features existentes: `agente`, `auth`, `configuracoes`, `conversas`, `crm`, `dashboard`, `notifications`, `prospeccao`, `studio`. Nem toda feature tem todas as subpastas (ex.: `dashboard` não tem `schemas/`). `src/pages/` existe vazia — o app usa só `src/app`.

```mermaid
flowchart TD
  R["src/app - rotas finas<br/>page.tsx so monta a tela"] --> P["src/ui/pages/Tela/TelaPage.tsx<br/>composicao e estado de UI"]
  P --> C["src/components/app e ui<br/>AppShell, DataTable, KpiCard, shadcn"]
  P --> H["features/feature/hooks<br/>TanStack Query"]
  H --> A["features/feature/api<br/>funcoes por rota /v1"]
  A -->|"DATA_SOURCE = api"| L["lib/api/client.ts apiFetch<br/>+ adapters.ts Zod"]
  A -->|"DATA_SOURCE = mock"| M["features/feature/mocks<br/>mockDelay em memoria"]
  L --> B["Backend NestJS /v1"]
  C --> T["styles/tokens.css<br/>tokens para Tailwind @theme"]
  P --> F["features/feature/schemas e lib<br/>Zod de form e regras puras"]
```

Regra prática: a rota em `src/app` **não** tem lógica (ex.: `src/app/(app)/prospeccao/page.tsx` apenas exporta `metadata` e renderiza `ProspeccaoPage`). Telas não chamam `fetch`; sempre via hook → api da feature.

Providers globais (`src/components/app/providers.tsx`): `QueryClientProvider` (staleTime 30 s, sem refetch ao focar a janela, **sem retry** para 4xx e para `ROUTE_NOT_IN_CONTRACT`, no máximo 1 retry para o resto), `MotionConfig reducedMotion="user"` e `TooltipProvider`.

---

## 3. Fluxo de dados

### 3.1 Camadas do cliente HTTP (`src/lib/api/client.ts`)

`apiFetch<T>(path, options)`:

- monta a URL a partir de `NEXT_PUBLIC_API_URL` (`src/lib/env.ts`, padrão `http://localhost:3101`);
- envia `credentials: 'include'` (cookie de sessão `fareja_session`, definido pelo backend);
- manda `X-Request-ID` (UUID novo) em **toda** chamada e `Idempotency-Key` quando o comando informa `idempotencyKey`;
- resposta não-2xx vira `ApiError` (`errors.ts`) a partir de `application/problem+json` (`ProblemDetails`: `type`, `title`, `status`, `code`, `requestId`, `detail`). Sem corpo legível, usa um fallback `HTTP_<status>`;
- 2xx sem corpo (ex.: 202) retorna `undefined`.

`describeError()` converte qualquer erro em mensagem pt-BR (401 "Sua sessão expirou…", 403 "Seu papel não permite…", `TypeError` de rede "Não foi possível falar com o servidor…").

### 3.2 Adapters e validação (`src/lib/api/adapters.ts`)

Toda resposta no modo `api` passa por um schema Zod (`wire.*`), que descreve o **formato real** do backend capturado em `src/lib/api/__fixtures__/live/*.json`. `parseWire()` falhando lança `ApiError` com `code: 'RESPONSE_SHAPE_MISMATCH'` (status 502 sintético): a tela mostra estado de erro em vez de quebrar a renderização. Funções `toLead`, `toConversation`, `toNotification`, `toAnalyticsSummary` etc. mapeiam o formato do backend para os tipos de tela em `provisional.ts`. Listas paginadas usam `fetchAll` (segue `next_cursor`, `limit=100`, teto de 20 páginas — um `shortcut:` documentado no código).

Tipos de contrato ficam em `contracts.ts` (espelham `docs/contracts/`); tipos que o OpenAPI ainda não define ficam isolados em `provisional.ts` (propostas do frontend, para o Tech Lead formalizar).

### 3.3 Fonte de dados: `api` x `mock`

`NEXT_PUBLIC_DATA_SOURCE` (`src/lib/env.ts`): `api` usa o backend; qualquer outro valor (inclusive vazio) cai em **`mock`**. Cada função de `features/*/api/*.ts` começa com `if (isMock()) return mockDelay(...)`. Os mocks:

- mantêm estado em memória da aba (importar, mover lead, criar projeto persistem até recarregar);
- lançam o mesmo `ApiError` (`mockProblem`) para exercitar 409/422/404;
- exibem o selo **"Dados fictícios"** (`DataSourceBadge`, `src/components/app/data-source-badge.tsx`), que só renderiza em `mock`.

**Rotas pendentes** (`src/lib/api/pending.ts`): para dado que ainda não tem rota no OpenAPI, no modo `api` a feature chama `routeNotInContract(...)` → `ApiError` 501 com `code: 'ROUTE_NOT_IN_CONTRACT'` (sem inventar rota nem cair no mock). Exemplos no código: atividades recentes do Dashboard, `getInsight` de Conversas, decisão de revisão de duplicatas na Prospecção. O `QueryClient` não refaz tentativa nesses casos.

### 3.4 Leitura típica

```mermaid
sequenceDiagram
  participant UI as Componente da tela
  participant Hook as hook useQuery
  participant Api as features/x/api
  participant Cli as lib/api apiFetch
  participant BE as Backend /v1
  UI->>Hook: useLeads()
  Hook->>Api: listLeads()
  alt DATA_SOURCE = mock
    Api-->>Hook: mockDelay(dados ficticios)
  else DATA_SOURCE = api
    Api->>Cli: fetchAll("/v1/leads")
    Cli->>BE: GET /v1/leads?limit=100<br/>Cookie fareja_session + X-Request-ID
    BE-->>Cli: 200 JSON ou problem+json
    Cli-->>Api: JSON ou ApiError
    Api->>Api: parseWire Zod + toLead
    Note over Api: formato inesperado = RESPONSE_SHAPE_MISMATCH
    Api-->>Hook: Lead[]
  end
  Hook-->>UI: data, isPending, isError
  UI->>UI: Loading, ErrorState ou conteudo
```

### 3.5 Comando com idempotência (ex.: executar busca de prospecção)

A chave nasce quando o usuário confirma (não a cada render): repetir o clique reenvia a **mesma** chave e o backend não cobra/duplica.

```mermaid
sequenceDiagram
  participant UI as SearchPanel
  participant Hook as useRunSearch useMutation
  participant Api as runSearch
  participant Cli as apiFetch
  participant BE as Backend
  UI->>UI: onEstimate gera runKey = newId()
  UI->>Hook: mutate(estimateId, key)
  Hook->>Api: runSearch(estimateId, key)
  Api->>Cli: POST /v1/prospecting/searches<br/>body estimate_id, idempotencyKey
  Cli->>BE: Idempotency-Key + X-Request-ID + cookie
  alt sucesso
    BE-->>Cli: 2xx ProspectingRun status QUEUED
    Cli-->>UI: run, onRunStarted
  else erro
    BE-->>Cli: problem+json 4xx
    Cli-->>UI: ApiError, describeError no alerta
  end
```

Comandos com `Idempotency-Key` no código: executar busca, buscar Place Details, importar candidatos, abrir conversa, handoff, enviar mensagem humana, mensagem simulada recebida e criar projeto do Studio. Ações sem chave: `suggestions`, `handoff/accept`, `automation`, `transitions`, `ai/providers/test`, `ai/simulations`, criar documento de conhecimento, propostas.

---

## 4. Autenticação e sessão

Arquivos: `src/features/auth/{api,hooks,schemas}`, `src/ui/pages/Login/LoginPage.tsx`, `src/components/app/header.tsx`.

- Login: formulário RHF + Zod (`loginSchema`: e-mail válido, senha 8–200). Em caso de sucesso `router.push('/dashboard')`. No login, **401 = "E-mail ou senha incorretos."** (não "sessão expirou").
- Sessão: `useSession()` (`GET /v1/auth/session`, `staleTime` 5 min, queryKey `['session']`). O cookie `fareja_session` é gerido pelo backend; o frontend nunca lê o cookie.
- **Não há middleware/guard de servidor** (não existe `middleware.ts`/`proxy.ts`). A proteção é no cliente: `UserMenu` no `Header` observa `useSession()`; se o erro for `401`, faz `router.replace('/login')`. Consequência: páginas `(app)` renderizam o shell antes de a sessão ser confirmada; chamadas de negócio com 401 mostram "Sua sessão expirou. Entre novamente." via `describeError`.
- Logout: `POST /v1/auth/logout`, depois `queryClient.clear()` e `router.push('/login')` (mesmo se o POST falhar, via `finally`).
- Em `mock`, qualquer credencial válida no formato entra e o login exibe "Modo demonstração: login fictício".

```mermaid
sequenceDiagram
  participant U as Usuario
  participant LP as LoginPage
  participant Cli as apiFetch
  participant BE as Backend
  participant H as Header UserMenu
  U->>LP: e-mail e senha
  LP->>LP: loginSchema Zod
  LP->>Cli: POST /v1/auth/login
  Cli->>BE: credentials include
  BE-->>Cli: 2xx + Set-Cookie fareja_session
  LP->>U: router.push dashboard
  H->>Cli: useSession GET /v1/auth/session
  Cli->>BE: Cookie fareja_session
  alt sessao valida
    BE-->>H: user, organization, role
    H->>U: nome e papel no menu
  else 401
    BE-->>H: problem+json 401
    H->>U: router.replace login
  end
  U->>H: Sair
  H->>BE: POST /v1/auth/logout
  H->>H: queryClient.clear e vai para login
```

---

## 5. Fluxo por tela

Todas as telas seguem o padrão: página (`ui/pages`) → hooks da feature → api da feature. Estados de carregamento/erro/vazio usam `LoadingSkeleton`, `ErrorState`, `EmptyState`, `QueryState` (`src/components/app/states.tsx`).

### 5.1 Dashboard — `ui/pages/Dashboard/DashboardPage.tsx`

`GET /v1/analytics/summary` (`features/dashboard/api/dashboard.ts`) → `toAnalyticsSummary` → KPIs, funil e gráficos (`components/app/charts/`). `listRecentActivities` não tem rota no contrato: no modo `api` devolve `ROUTE_NOT_IN_CONTRACT` (a tela deve tratar como indisponível). Notificações (sino do header): `GET /v1/notifications`.

### 5.2 Prospecção — `ui/pages/Prospeccao/ProspeccaoPage.tsx`

Busca em **duas etapas**: estimar (sem custo, sem chamar o Google) → confirmar e executar (paga no modo real; teto de chamadas 1–21; raio 1–50 km). A execução é assíncrona: a página faz **polling** do run a cada 1,5 s enquanto `QUEUED`/`RUNNING` (`useRun`, `refetchInterval`) e só carrega candidatos quando o status é `COMPLETED` ou `BUDGET_EXCEEDED`.

```mermaid
sequenceDiagram
  participant U as Usuario
  participant SP as SearchPanel
  participant PG as ProspeccaoPage
  participant BE as Backend
  U->>SP: nicho, cidade (opções avançadas: raio, teto)
  SP->>BE: POST /v1/prospecting/estimates
  BE-->>SP: estimate_id, custo estimado
  Note over U,SP: fonte com custo (Google): o usuário confirma<br/>fonte sem custo: executa no mesmo clique
  SP->>BE: POST /v1/prospecting/searches<br/>Idempotency-Key
  BE-->>PG: run QUEUED
  loop a cada 1,5 s ate COMPLETED
    PG->>BE: GET /v1/prospecting/searches/runId
  end
  PG->>BE: GET .../candidates?view=new
  BE-->>PG: itens + counts new, previous, uncertain
  U->>PG: selecionar e Enviar para o CRM
  PG->>BE: POST .../import com place_ids<br/>Idempotency-Key
  BE-->>PG: created, duplicates
```

Pontos importantes:

- **Visões de candidatos** (`candidateView` em `features/prospeccao/lib/eligibility.ts`, espelha `?view=`): `new` (nova, sem dúvida), `previous` (já prospectada/cliente/não contatar — só consulta) e `uncertain` (match de identidade `LOW` — revisar; unificação nunca é automática).
- **Banner de dedup** (`components/dedup.tsx`): na aba Novas, informa quantas já prospectadas foram ocultadas e por motivo, com atalho para a aba "previous".
- **Regra de contato única** `canContact()`: só candidata `NEW`, sem `exclusion_reason` e sem confiança `LOW` pode ir para CRM/conversa; `DO_NOT_CONTACT` bloqueia com motivo próprio.
- **Score provisório**: `isScoreProvisional` (`score_is_provisional` ou ainda sem Place Details); o painel da empresa rotula "Score provisório" e oferece "Buscar detalhes" (`POST .../candidates/{placeId}/details`, 1 chamada).
- **Places simulada**: se todos os itens têm `place_id` com prefixo `sim_` (`isSimulatedPlace`; `shortcut` no código por falta de flag no contrato), a página mostra o aviso "Places simulada: empresas fictícias, sem custo".
- **Mapas**: `MapArea` carrega por `next/dynamic` (`ssr: false`) o `ProspectMap` (Google) quando há `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` e a fonte é Google; com fonte OpenStreetMap ou sem chave, carrega `OsmMap` (Leaflet + tiles OSM, atribuição "© OpenStreetMap contributors" visível, mesmos pinos e legenda). No modo `api`, só **conteúdo real da Google** sem chave fica oculto ("Resultados ocultos sem o mapa Google"); dados do OpenStreetMap aparecem sempre.
- **Fonte OpenStreetMap** (FR-PROS-007): a página sabe a fonte pelo campo `source` da execução/candidato; mostra "Fonte: OpenStreetMap (dados abertos, sem custo)", a estimativa sai "Sem custo" e o painel oferece "Buscar detalhes (sem custo)".
- **Segmento**: combobox acessível (`components/segment-combobox.tsx`, padrão WAI-ARIA: setas, Enter, Esc) com nichos sugeridos (`lib/niches.ts`, ticket alto primeiro; cópia da tabela do backend) e texto livre.
- "Conversar" importa o lead se preciso e navega para `/conversas?lead=<id>`.
- Decisão de revisão de duplicata (`resolveUncertainMatch`) ainda não tem rota: no modo `api` falha com `ROUTE_NOT_IN_CONTRACT`.

### 5.3 Conversas — `ui/pages/Conversas/ConversasPage.tsx`

Layout em 2–3 colunas: lista (`ConversationList`), chat (`ChatPanel`) e painel do Agente IA (`InsightsPanel`; em telas menores abre num `Sheet`). O botão **"Canal WhatsApp: …"** (`ChannelStatus`) é um popover **somente leitura** com `GET /v1/messaging/status`: provedor, conexão, "Envio real: Habilitado/Desabilitado" e data da checagem. Se o servidor responder 404, o estado vira `null` e a UI diz "estado não informado" (nunca inventa conexão). Não pareia nem habilita envio real.

```mermaid
sequenceDiagram
  participant U as Operador
  participant IP as InsightsPanel
  participant CP as ChatPanel
  participant BE as Backend
  U->>IP: Gerar sugestao
  IP->>BE: POST /v1/conversations/id/suggestions
  BE-->>IP: classificacao, rascunho, decisao RESPOND WAIT HANDOFF STOP
  Note over IP: nada e enviado automaticamente
  U->>IP: Usar sugestao
  IP->>CP: copia texto para o campo de resposta
  alt IA ativa ou aguardando humano
    U->>IP: Assumir conversa
    IP->>BE: POST /handoff e depois /handoff/accept
    BE-->>IP: HUMAN_ACTIVE
  end
  U->>CP: Enviar mensagem
  CP->>BE: POST /v1/conversations/id/messages<br/>Idempotency-Key
  BE-->>CP: 202 enfileirado
  Note over CP: invalida conversas e crm
```

- **Sugestões**: geradas sob demanda; só `HUMAN_ACTIVE`/`AUTOMATION_PAUSED` (`HUMAN_SEND_STATES`) permitem envio humano; "Enviar sugestão" só **copia** para o campo (teste: `ConversasPage.test.tsx`). A `decision` (`AgentAction`) exibida é a que a API devolve; `features/conversas/lib/decision.ts` só alimenta o mock.
- **Handoff / automação**: `useAssumeConversation` cria o handoff quando preciso e aceita; `useSetAutomation` pausa/retoma/devolve à IA (`POST /automation`). Transições inválidas retornam 409 `CONVERSATION_TRANSITION_INVALID` (explicado na UI).
- Toda mutação de conversa invalida `['crm']` (envio e resposta podem mover o lead para `CONTACTED`/`REPLIED`) e as chaves de conversas. No modo `api` o `insight` não é invalidado, porque a rota de leitura não existe (501) e apagaria a última sugestão.
- Canal é sempre simulado nesta versão (`channel: 'SIMULATED'`); há "mensagem recebida simulada" (`POST /simulated-inbound`, só desenvolvimento).
- Abrir conversa (`POST /v1/conversations`) exige lead com contato permitido (409 `CONTACT_NOT_ALLOWED` no mock).

### 5.4 CRM — `ui/pages/CRM/CRMPage.tsx`

Dois modos (ToggleGroup): **kanban** (`sections/Kanban.tsx`) e **tabela** (TanStack Table via `DataTable`), com busca, filtros por status/tag e `LeadDrawer` (`?lead=<id>` na URL). Colunas do kanban agrupam `LeadStatus` (Novo lead, Qualificação, Em conversa, Proposta, Fechado); soltar/mover (`MoveMenu`) pede `POST /v1/leads/{id}/transitions` com `{ to, reason }`.

- **Autoridade é o backend.** `features/crm/lib/lead-fsm.ts` só espelha a tabela para o mock e para sugerir próximos passos. `CONTACT_ALLOWED → CONTACTED` e `CONTACTED → REPLIED` são **só do sistema**; `LOST` exige motivo (422 `REASON_REQUIRED`); `OPTED_OUT` é terminal.
- **Tratamento de 409**: o `onError` da mutação mostra "Não foi possível mover X para Y: <detalhe do problem+json>" (`describeError`); em `onSettled` a lista inteira é recarregada (`['crm']`), então o card volta à posição real.
- **Importar CSV** (`sections/ImportCsvDialog.tsx`, FR-LEAD-006): diálogo em 3 passos — (1) arquivo pelo botão, arrastar e soltar ou texto colado → `POST /v1/leads/imports/preview`; (2) conferir o mapeamento (um select por campo, amostra das linhas, segmento padrão); (3) `POST /v1/leads/imports` com `Idempotency-Key` e relatório (criados, duplicados, revisão, suprimidos, inválidos, lista por linha). O parse é no backend (o arquivo vai em bytes, sem `file.text()`, para não estragar Windows-1252). Ao fim invalida `['crm']`. Importar não cria permissão de contato.
- Proposta (`ProposalForm`): cria a oportunidade se faltar (`POST /v1/opportunities`) e registra `POST /v1/opportunities/{id}/proposals`; mover para `PROPOSAL` exige proposta com valor informado por humano (409 `PROPOSAL_REQUIRED` no mock). Corpos dessas rotas são propostas do frontend (comentadas no código).

- **Propostas e contratos** (`sections/LeadDocuments.tsx`, FR-CRM-004/005): na gaveta do lead, "Montar proposta" abre `features/documentos/components/ProposalBuilder.tsx` (pacotes de `GET /v1/proposals/catalog-options` com o "inclui" editável, preço do catálogo ou item livre digitado, desconto só se o catálogo tiver política, pagamento, validade, observações; `POST /v1/proposals`). Depois: "Baixar PDF" (`downloadPdf`, blob com cookie), "Copiar mensagem para WhatsApp" e "Marcar como enviada"; na lista, Aceita/Recusada e "Gerar contrato" (`ContractDialog`: campos editáveis, "Emitir contrato" com `Idempotency-Key`, versões com SHA-256, PDF assinado opcional, cancelar com motivo). Contrato: **MODELO — revisar com advogado antes de usar**. No modo `mock` o PDF não é gerado (aviso `MOCK_NO_PDF`).

### 5.4.1 Documentos — `ui/pages/Documentos/DocumentosPage.tsx`

Rota `/documentos` (item "Documentos" na barra lateral, FR-CRM-006): tabela de propostas e contratos (`GET /v1/documents`) com filtros por tipo, status e cliente e as mesmas ações da gaveta (`features/documentos/components/DocumentActions.tsx`).

### 5.5 Agente IA — `ui/pages/AgenteIA/AgenteIAPage.tsx`

Abas (sincronizadas com `?tab=`; voltar e recarregar mantêm a aba): Visão geral, Modelos, Base de conhecimento, Playbook, Simulações.

- **`GET /v1/ai/status`** alimenta Visão geral/Modelos (`engine`, `ollama`, `model`, `embed_model`, `index`) — nada de latência inventada. O teste de provedor (`POST /v1/ai/providers/test`) roda no servidor; a tela nunca envia URL do Ollama.
- Base de conhecimento: `GET/POST /v1/knowledge/documents` (o campo `content` do formulário vai como `body`).
- Simulações: `POST /v1/ai/simulations` devolve 202 (execução enfileirada); no modo `api` o contrato ainda não define corpo nem resultado, então a tela mostra "enfileirado". Playbook e cenários vêm de mock/rotas pendentes **(confirmar por aba no código antes de depender)**.

### 5.6 Studio — `ui/pages/Studio/StudioPage.tsx`

Biblioteca de templates (`GET /v1/studio/templates?niche=`), projetos (`GET /v1/studio/projects`) e criação (`POST /v1/studio/projects` com `Idempotency-Key`, corpo `{ opportunity_id, template_id, company_name }`, validado por `createProjectSchema`). Regras (refletidas no mock e esperadas do backend): oportunidade precisa estar **WON** (409 `OPPORTUNITY_NOT_WON`), no máximo um projeto por oportunidade (409 `PROJECT_ALREADY_EXISTS`), mesma chave devolve o mesmo projeto. `?opportunity=<id>` pré-seleciona a oportunidade. O backend ainda não devolve nicho/descrição/páginas/paleta do template (`provisional.ts`).

---

## 6. Design System, tema e acessibilidade

### 5.8 Campanhas — `ui/pages/Campanhas/CampanhasPage.tsx`

Rota `/campanhas` (item "Campanhas" na barra lateral; detalhe em `?id=`). Lista; **Nova campanha** (nichos, cidade, status, filtro de site, score mínimo, leads por nicho, teto diário, janelas, intervalo, envio automático ou manual) com **Ver lista do dia** (`POST /v1/campaigns/preview`); detalhe com painel do dia (enviados/teto, agendados, para revisar, gerando, respostas, opt-outs, falhas, próxima janela), **Gerar lote do dia**, **Agendar envio** e **Pausar/Retomar** (owner/admin), revisão por mensagem (editar, descartar, restaurar; notas de bloqueio em texto) e **Aprovar selecionados** com justificativa do interesse legítimo e confirmação da opção de sair. Envio manual: Copiar texto, Abrir no WhatsApp (`wa.me` com o texto) e Marcar como enviado. No modo `mock` as ações pedem o backend real (campanha envia mensagem de verdade). API em `features/campanhas/api/campanhas.ts`; regras de UI em `features/campanhas/lib/campanhas-lib.ts`.

### 5.7 Configurações — `ui/pages/Configuracoes/ConfiguracoesPage.tsx`

Rota `/configuracoes` (item "Configurações" na barra lateral), abas em `?tab=` (`perfil` padrão, `empresa`, `catalogo`, `whatsapp`); só a aba aberta monta. Botão "Agente IA" leva a `/agente`.

- **Perfil:** nome de exibição (`PATCH /v1/users/me`, 2–120), e-mail e papel só leitura.
- **Empresa:** site (`GET/PATCH /v1/organizations/current`, owner/admin). Nome comercial, "Sobre a empresa" e regiões editam o **rascunho do agente** (`PUT /v1/organizations/current/agent-config/draft/organization` e `.../ideal_customer`, reenviando o público-alvo atual); a tela avisa que o rascunho só vale depois de simulado e ativado (tela de ativação **PENDENTE**). viewer não vê o contexto do agente (403 do backend).
- **Catálogo comercial:** editor de `GET/PUT /v1/settings/commercial-catalog` validado com `CatalogSchema` (espelho de `CommercialCatalog.schema.json`); sales/viewer só leem.
- **Marca e documentos** (`?tab=marca`, `sections/marca.tsx`, FR-ADMIN-004): logotipo PNG/JPG até 1 MB (`POST /v1/settings/brand/logo`) e dados de emissão (`GET/PUT /v1/settings/brand`) usados nos PDFs; owner/admin editam. A cor da marca é dado do cliente (mock em `features/documentos/mocks/brand.json`), não token de tema.
- **WhatsApp:** estado de `GET /v1/messaging/status`; avisos de risco (Baileys não oficial, número dedicado, bloqueio). Modo simulado → passo a passo do servidor (só nomes de variáveis). Sessão real + owner/admin → "Conectar com QR Code" / "Conectar com código" (E.164), QR desenhado no navegador por `qrcode-generator` 2.0.4 (sem dependências; preto no branco nos dois temas, tokens `--qr-dark`/`--qr-light`), contagem de validade, "Gerar novo" e "Cancelar pareamento"/"Desconectar" com confirmação. `GET /v1/messaging/whatsapp/pairing` é consultado a cada 2 s com `gcTime: 0`.
- **Mock:** `localStorage['fareja.mock.whatsapp'] = 'real'` simula a sessão real (QR de demonstração que não pareia nada).

### 6.1 Tokens (`src/styles/tokens.css`)

É o **único** arquivo com valores de cor. Cadeia:

```mermaid
flowchart LR
  A["Paleta da marca<br/>--brand-carbon, turquoise, gold..."] --> B["Tokens semanticos<br/>--surface, --text, --primary, --tint-*"]
  B --> C["Variaveis shadcn<br/>--background, --card, --accent..."]
  C --> D["@theme inline<br/>--color-surface, --color-primary..."]
  D --> E["Utilidades Tailwind<br/>bg-surface, text-muted-foreground"]
```

- `:root` define o tema claro e `.dark` redefine para o escuro (variante `dark` do Tailwind: `@custom-variant dark (&:is(.dark *))` em `src/app/globals.css`).
- `@theme inline` expõe os tokens como utilidades (`bg-surface`, `bg-subtle`, `border-border-strong`, `text-link`, `bg-tint-danger`, `bg-sidebar`…). Componentes **não** usam hex/rgb/cores nomeadas do Tailwind.
- A cor dourada da marca é `--highlight`, não `--accent`, porque o shadcn usa `--accent` para hover de menus.
- **Tema**: preferência `light | dark | system` em `localStorage` (`fareja-theme`); um script no `<head>` (`themeInitScript`, `components/app/theme.tsx`) aplica a classe `dark` antes da hidratação para evitar flash.
- Fontes: Inter e Sora via `next/font/google`. Logos/ícones em `public/`.

### 6.2 Teste de contraste (`src/styles/tokens.test.ts`)

Resolve os tokens dos dois temas e verifica pares texto/fundo em **WCAG AA**, e também varre `src/` para garantir que nenhum hex, `rgb()/hsl()/oklch()` ou cor nomeada do Tailwind exista fora de `tokens.css`.

### 6.3 Acessibilidade (convenções vistas no código)

- Link "Pular para o conteúdo" e `<main id="conteudo" tabIndex={-1}>` no `AppShell`.
- `:focus-visible` global com `--focus-ring`; `MotionConfig reducedMotion="user"`.
- Regiões `aria-live="polite"` para status de busca, estimativa, avisos e estado do canal; `role="alert"` em erros.
- **Retorno de foco**: os wrappers compartilhados `Dialog` e `Sheet` (`src/components/ui/dialog.tsx` e `sheet.tsx`) usam o hook `useReturnFocus`, que devolve o foco a quem abriu o modal/drawer ao fechar, inclusive quando a abertura é controlada por estado (busca global, drawer do lead no CRM, histórico comercial, painel da empresa, sheet do Agente IA). Exceção intencional: em Conversas, ao aplicar uma sugestão, `onCloseAutoFocus` foca o campo de resposta (`ConversasPage.tsx`).
- Campos com `aria-invalid`/`aria-describedby`, ícones decorativos com `aria-hidden`, tabelas com `caption`.
- Selo "Dados fictícios" em toda vista com mock.

---

## 7. Como conversa com o resto do sistema

```mermaid
flowchart LR
  BR["Navegador"] -->|"HTTP :3100"| FE["Container frontend<br/>Next.js standalone"]
  BR -->|"fetch /v1 com cookie<br/>NEXT_PUBLIC_API_URL"| BE["Backend NestJS :3101"]
  BE --> DB[("Postgres / Redis")]
  BE --> AI["AI Engine"]
  BE --> GW["Gateway WhatsApp"]
  AI --> OL["Ollama"]
  FE -. "nunca fala direto" .-x AI
  FE -. "nunca fala direto" .-x DB
  FE -. "nunca fala direto" .-x GW
```

Pontos a ter claros:

- O Next serve a UI na porta **3100**; as chamadas de dados são feitas **pelo navegador** diretamente ao backend na URL `NEXT_PUBLIC_API_URL` (padrão `http://localhost:3101`). Não há rewrite/proxy no `next.config.ts`. Por isso o backend precisa aceitar a origem do frontend com credenciais (CORS) **(incerto: configuração de CORS do backend não foi verificada aqui; ver `backend/` e `docs/ENVIRONMENT.md`)**.
- `docker/compose.yml`: só `frontend` (3100) e `backend` (3101) publicam portas, em `127.0.0.1`. Postgres, Redis, AI Engine e Ollama não publicam porta. O frontend está na rede `edge` e depende do backend saudável.
- Dados de IA e WhatsApp chegam **sempre via backend** (`/v1/ai/status`, `/v1/messaging/status`, `/v1/conversations/...`).

### Variáveis de ambiente (`.env.example`)

Copie para `.env.local` (nunca versionar). Todas `NEXT_PUBLIC_*` vão para o navegador: **sem segredo**.

| Variável                          | Padrão                  | Função                                                                       |
| --------------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`             | `http://localhost:3101` | URL do backend NestJS                                                        |
| `NEXT_PUBLIC_DATA_SOURCE`         | `mock`                  | `mock` (dados fictícios) ou `api` (backend real)                             |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | vazio                   | Chave de navegador do Maps (restrita por referrer). Vazia = mapa Leaflet/OSM |
| `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`  | vazio                   | Map ID (o estilo vem do Map ID)                                              |

Atenção: o padrão **em desenvolvimento é `mock`**, mas o `docker/frontend/Dockerfile` e o `compose.yml` usam `api` como padrão do build.

### Docker (`docker/frontend/Dockerfile`)

Build multi-stage: `pnpm install --frozen-lockfile` → `pnpm build` → runtime com `.next/standalone` (por isso `output: 'standalone'`), `USER node`, `CMD node server.js`, porta 3100. As quatro `NEXT_PUBLIC_*` entram como **ARG/ENV no build**: o Next as embute no bundle, então mudar a URL do backend exige **rebuild da imagem**, não basta alterar variável em runtime. O próprio Dockerfile avisa (comentário) que o build ainda "não foi buildado" naquele momento — confirme o estado atual rodando o build.

---

## 8. Comandos, testes e troubleshooting

### Comandos (`package.json`)

| Comando                             | O que faz                                      |
| ----------------------------------- | ---------------------------------------------- |
| `pnpm install`                      | instala dependências                           |
| `pnpm dev`                          | `next dev --port 3100`                         |
| `pnpm build`                        | `next build` (gera `.next/standalone`)         |
| `pnpm start`                        | `next start --port 3100`                       |
| `pnpm lint`                         | `eslint .`                                     |
| `pnpm typecheck`                    | `tsc --noEmit`                                 |
| `pnpm test`                         | `vitest run` (jsdom, `src/**/*.test.{ts,tsx}`) |
| `pnpm format` / `pnpm format:check` | Prettier (com plugin Tailwind)                 |

Rodar com backend real: `NEXT_PUBLIC_DATA_SOURCE=api` e `NEXT_PUBLIC_API_URL` em `.env.local`, backend no ar e reinicie o `pnpm dev`.

### O que os testes cobrem

| Grupo                | Arquivos                                                                                                                                        | Cobertura                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Cliente HTTP         | `lib/api/client.test.ts`                                                                                                                        | cookie/`X-Request-ID`/`Idempotency-Key`, query, 202 sem corpo, problem+json → `ApiError`, erro sem corpo                                        |
| Adapters / contratos | `lib/api/adapters.test.ts`, `contracts.test.ts`                                                                                                 | mapeamento wire → tela, `RESPONSE_SHAPE_MISMATCH`, mocks e **fixtures live** contra os schemas do contrato, enum `LeadStatus` igual ao contrato |
| Regras puras         | `features/crm/lib/lead-fsm.test.ts`, `conversas/lib/decision.test.ts`, `agente/lib/decide-action.test.ts`, `prospeccao/lib/eligibility.test.ts` | tabela de transições, motor de decisão (STOP/WAIT/HANDOFF/RESPOND), elegibilidade de contato, score provisório e origem simulada                |
| API/mocks            | `conversas/api/*.test.ts`, `conversas/mocks/conversas.test.ts`, `studio/api/studio.test.ts`                                                     | `messaging/status` 404 → `null`, avanço de status pelo sistema, regras do Studio (409, idempotência), validador estrito                         |
| Componentes/telas    | `prospeccao/components/prospecting-ui.test.tsx`, `ui/pages/{Conversas,Login,AgenteIA}/*.test.tsx`, `components/app/data-source-badge.test.tsx`  | abas e banner de dedup, bloqueio de contato, envio de sugestão, 401 no login, selo "Dados fictícios"                                            |
| Design               | `styles/tokens.test.ts`                                                                                                                         | contraste WCAG AA nos dois temas e ausência de cor fora de `tokens.css`                                                                         |

### Troubleshooting

| Sintoma                                                                     | Causa provável / ação                                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Selo "Dados fictícios" em tudo                                              | `NEXT_PUBLIC_DATA_SOURCE` não é `api`. Ajuste `.env.local` e reinicie (variável é lida no build/start)                   |
| "Não foi possível falar com o servidor. Verifique se o backend está no ar." | `TypeError` de rede: backend parado, `NEXT_PUBLIC_API_URL` errada ou CORS bloqueando (veja o console do navegador)       |
| Redireciona para `/login` / "Sua sessão expirou"                            | 401: cookie `fareja_session` ausente/expirado. Faça login de novo; cross-origin exige backend com credenciais permitidas |
| "Resposta do servidor em formato inesperado" (`RESPONSE_SHAPE_MISMATCH`)    | o backend mudou o formato. Atualize `wire.*` em `lib/api/adapters.ts` e recapture `__fixtures__/live/`                   |
| "… ainda não está disponível nesta versão" (`ROUTE_NOT_IN_CONTRACT`)        | rota pendente no contrato; esperado no modo `api` (ver 3.3)                                                              |
| Mapa mostra "Mapa indisponível — chave não configurada"                     | defina `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` e `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`                                              |
| Lista da Prospecção oculta no modo `api`                                    | dados reais da Places sem chave do Maps; configure a chave (ou use a Places simulada do backend)                         |
| Mover lead retorna erro 409/422                                             | transição fora da tabela, só-sistema, `LOST` sem motivo ou `PROPOSAL` sem proposta; a mensagem vem do backend            |
| Mudei `NEXT_PUBLIC_*` no Docker e nada mudou                                | as variáveis são embutidas no **build**; refaça o build da imagem                                                        |
| `pnpm` reclama de engine                                                    | use Node `>=26` e `pnpm@11.3.0`                                                                                          |

---

## Referências no repositório

`docs/contracts/openapi.backend.v1.yaml` (contrato), `docs/contracts/README.md` (LeadStatus, AgentAction), `docs/DESIGN.md` (design system), `docs/ARCHITECTURE.md`, `docker/README.md`.
