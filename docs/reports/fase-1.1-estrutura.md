# Relatório da Fase 1.1 — estrutura e validação dos documentos

> Gerado em 2026-11-18 por script (`docscheck.py`, `contractcheck.py`) sobre o estado dos arquivos nesta data. Linha de base: [`docs/archive/pre-fase-1.1/`](../archive/pre-fase-1.1/), conferida contra `MANIFESTO.json` antes de qualquer edição.

## 1. Estrutura de títulos (antes × depois)

| Documento | Títulos antes | Títulos depois | Níveis e ordem iguais |
|---|---:|---:|---|
| `PROJECT_CONTEXT.md` | 9 | 9 | sim |
| `README.md` | 26 | 26 | sim |
| `AGENTS.md` | 10 | 10 | sim |
| `CLAUDE.md` | 16 | 16 | sim |
| `docs/API.md` | 32 | 32 | sim |
| `docs/ARCHITECTURE.md` | 9 | 9 | sim |
| `docs/CHANGELOG.md` | 33 | 33 | sim |
| `docs/DATABASE.md` | 14 | 14 | sim |
| `docs/DECISIONS.md` | 405 | 405 | sim |
| `docs/DEPLOY.md` | 10 | 10 | sim |
| `docs/DESIGN.md` | 24 | 24 | sim |
| `docs/ENVIRONMENT.md` | 19 | 19 | sim |
| `docs/PRD.md` | 14 | 14 | sim |
| `docs/spec/spec-driven-development.md` | 140 | 140 | sim |
| **Total** | **761** | **761** | |

Nenhum título foi adicionado ou removido. O texto de um título só mudou quando carregava resíduo do produto de origem, caminho ou link inexistente, número duplicado ou afirmação desatualizada.

## 2. Títulos renomeados (44)

| Documento | Nível | Antes | Depois |
|---|---:|---|---|
| `README.md` | 1 | Fareja.AI - O app de viagens que conecta pessoas pelo mesmo destino e datas, com segurança ativa e roteiros por IA | Fareja.AI — Prospecção B2B, CRM e IA comercial local |
| `README.md` | 3 | Raiz (orquestração Turborepo) | Raiz (orquestração) |
| `README.md` | 3 | API (`apps/backend`) — `pnpm --filter backend <script>` | API (`backend/`) — `pnpm --dir backend <script>` |
| `README.md` | 3 | IA (`apps/ai_engine`) — Python, comandos via `uv` | IA (`ai_engine/`) — Python, comandos via `uv --directory ai_engine` |
| `README.md` | 3 | Web (`apps/frontend`) — `pnpm --filter frontend <script>` | Web (`frontend/`) — `pnpm --dir frontend <script>` |
| `README.md` | 3 | Database (`database`) — `pnpm --filter @Fareja.AI/database <script>` | Database (`database/`) — Prisma via `pnpm --dir backend db:<script>` |
| `docs/API.md` | 4 | Exemplo detalhado — POST `/v1/auth/register` | Exemplo detalhado — POST `/v1/prospecting/estimates` |
| `docs/API.md` | 3 | `prospecting` — intents, checklist, wishlist, summary | `prospecting` — estimativas e execuções de busca |
| `docs/API.md` | 3 | `campaigns` — posts, comentários, votos, denúncias, feed | `campaigns` — campanhas, rascunhos, aprovação e agenda |
| `docs/API.md` | 3 | `prospecting` · `search` · `map` · `geo` · `listings` | `prospecting` — candidatos, detalhes e importação |
| `docs/API.md` | 3 | `content-knowledge` — `/v1/content` (M38 · \[ADR-43\](DECISIONS.md#adr-43)) | `content-knowledge` — `/v1/content` |
| `docs/API.md` | 3 | `privacy` — `/v1/privacy` (M83 · \[ADR-61\](DECISIONS.md#adr-61)) | `privacy` — `/v1/privacy` |
| `docs/API.md` | 3 | `admin` — `/v1/admin` (guard `Admin`, `Mod` onde indicado) | `admin` — `/v1/admin` (guard `owner`/`admin`) |
| `docs/CHANGELOG.md` | 2 | \[Não publicado\]\[Não publicado\] | \[Não publicado\] |
| `docs/CHANGELOG.md` | 2 | \[0.1.0\]\[0.1.0\] - 2026-07-09 | \[0.0.0\] - 2026-11-18 |
| `docs/DECISIONS.md` | 2 | ADR-04 — Adapter do prospector existente | ADR-04 — Prospecção integrada ao backend |
| `docs/DECISIONS.md` | 3 | Decisão provisória (o que o M28 já entregou) | Decisão provisória |
| `docs/DECISIONS.md` | 2 | ADR-49 — Posição herdada: decisão a reavaliar | ADR-77 — Posição herdada: decisão a reavaliar |
| `docs/DECISIONS.md` | 2 | ADR-50 — Posição herdada: decisão a reavaliar | ADR-78 — Posição herdada: decisão a reavaliar |
| `docs/DECISIONS.md` | 2 | ADR-51 — Posição herdada: decisão a reavaliar | ADR-79 — Posição herdada: decisão a reavaliar |
| `docs/DECISIONS.md` | 2 | ADR-52 — Posição herdada: decisão a reavaliar | ADR-80 — Posição herdada: decisão a reavaliar |
| `docs/DECISIONS.md` | 3 | Estendida pela M70 (06/set) | Extensão registrada |
| `docs/DECISIONS.md` | 3 | Emendada pela Onda 3 (11/nov/2026) | Emenda registrada |
| `docs/DECISIONS.md` | 3 | Por que não fere o walled-garden | Justificativa |
| `docs/DEPLOY.md` | 3 | Serviço `ai-engine` (M26 — Python/FastAPI, interno) | Serviço `ai-engine` (Python/FastAPI, interno) |
| `docs/DESIGN.md` | 3 | Design system (`@Fareja.AI/ui`, em `packages/ui/src`) | Design system (tokens em `frontend/src/styles/tokens.css`) |
| `docs/DESIGN.md` | 3 | Componentes do app (`apps/frontend/src/components/ui`) | Componentes do app (`frontend/src/components/ui`) |
| `docs/DESIGN.md` | 2 | 14. Admin (`apps/admin-Fareja.AI`) | 14. Admin (área de configurações em `frontend/`) |
| `docs/ENVIRONMENT.md` | 3 | Toolchain AIOX (raiz `.env` — framework de dev, não é o app) | Raiz — `.env` (compose, backend e worker) |
| `docs/ENVIRONMENT.md` | 3 | App — `apps/frontend` (Coolify · público) | Frontend — `frontend/.env.local` (público no navegador) |
| `docs/ENVIRONMENT.md` | 3 | App — `apps/backend` (Coolify) | Backend — `backend/` (lê o `.env` da raiz) |
| `docs/ENVIRONMENT.md` | 3 | App — `apps/ai_engine` (Coolify · serviço Python interno) | AI Engine — `ai_engine/.env` (serviço Python interno) |
| `docs/ENVIRONMENT.md` | 3 | Testes de integração (`pnpm --filter backend test:itest` · só local) | Testes de integração (`pnpm --dir backend test:int`) |
| `docs/ENVIRONMENT.md` | 2 | Rate limit na borda (Cloudflare) — configuração fora do código | Rate limit na borda — configuração fora do código |
| `docs/spec/spec-driven-development.md` | 3 | 1.4. Personas (briefing §1) | 1.4. Personas |
| `docs/spec/spec-driven-development.md` | 3 | 1.5. Princípios (briefing §2 — guiam toda decisão) | 1.5. Princípios (guiam toda decisão) |
| `docs/spec/spec-driven-development.md` | 3 | 1.6. Metas do MVP (primeiro ciclo, briefing §1) | 1.6. Metas do MVP (primeiro ciclo) |
| `docs/spec/spec-driven-development.md` | 3 | 2.3. Transições de tier (detalhe em §10.2) | 2.3. Papéis que disparam transições (detalhe em §10.2) |
| `docs/spec/spec-driven-development.md` | 3 | 3.16. Busca e filtros (`search`) | 3.17. Analytics (`analytics`) |
| `docs/spec/spec-driven-development.md` | 2 | 4. Requisitos Não-Funcionais (NFR-01..09) | 4. Requisitos Não-Funcionais (NFR-001..009) |
| `docs/spec/spec-driven-development.md` | 3 | 8.1. Route map — `apps/frontend` (Next.js (router a auditar)) | 8.1. Route map — `frontend/` (Next.js App Router) |
| `docs/spec/spec-driven-development.md` | 3 | 8.3. Navegação principal (bottom nav — protótipo) | 8.3. Navegação principal (barra lateral e menu mobile) |
| `docs/spec/spec-driven-development.md` | 3 | 12.2. Critérios de aceite do ciclo (SPEC §6 — Definition of Done do "80%") | 12.2. Critérios de aceite do ciclo (Definition of Done do MVP) |
| `docs/spec/spec-driven-development.md` | 2 | 15. ADRs (resumo — íntegra em \[arquitetura-sistema.md\](../docs/architecture/arquitetura-sistema.md) §2) | 15. ADRs (resumo — íntegra em \[DECISIONS.md\](../DECISIONS.md)) |

## 3. Validações

| Verificação | Resultado |
|---|---|
| Links relativos e âncoras nos 14 documentos + rastreabilidade, plano e contratos | 0 quebrados |
| Resíduos do produto de origem (Glipy, viagens, Coolify, AIOX, `apps/`, `packages/`, códigos de milestone, âncoras ADR antigas, pasta de originais) | 0 ocorrências (exceções permitidas: guardrail literal em CLAUDE.md/AGENTS.md e a proibição de criar `apps/`/`packages/`) |
| Parágrafos com mais de 80 caracteres repetidos no mesmo documento | 0 |
| IDs FR definidos na matriz | 44, duplicados: 0 |
| IDs FR citados sem definição | 0 |
| IDs antigos (`FR-01`, `FR-PROS-01`) fora da tabela de mapeamento | 0 |
| Rotas da matriz × OpenAPI (backend e AI Engine), nos dois sentidos | 0 divergências |
| JSON Schemas válidos (draft 2020-12), `$ref` do OpenAPI resolvidos, `operationId` únicos, AI Engine sem rota de envio | OK (9 schemas, 33 caminhos no backend, 7 no AI Engine) |

## 4. Alinhamento PRD × SDD × contratos

| Conjunto | IDs FR | Diferença em relação à matriz |
|---|---:|---|
| Matriz (`docs/spec/rastreabilidade.md`) | 44 | — |
| PRD | 44 | faltando: nenhum; extras: nenhum |
| SDD | 44 | faltando: nenhum; extras: nenhum |
| Contratos (README + OpenAPI) | 31 | não citados (esperado para FR sem rota ou Pós-MVP): FR-ACCESS-002, FR-ACCESS-003, FR-ADMIN-001, FR-COMP-003, FR-EVT-001, FR-INT-001, FR-INT-002, FR-MSG-002, FR-NOTIF-002, FR-PROS-006, FR-SRCH-001, FR-STUDIO-001, FR-USER-001 |

## 5. Limites desta validação

- Diagramas Mermaid não foram renderizados.
- A checagem de repetição ignora linhas de tabela; tabelas foram revisadas manualmente pelos autores.
- Contrastes de cor em `docs/DESIGN.md` foram calculados pela fórmula WCAG, não medidos em componentes.
- Nenhum serviço, dependência ou container foi executado; versões vêm de metadados de registry.
