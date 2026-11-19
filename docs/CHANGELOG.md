# Changelog — Fareja.AI

> Mudanças reais do Fareja.AI, no formato [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e [SemVer](https://semver.org/lang/pt-BR/).

> Versão anterior arquivada em [archive/pre-fase-1.1/docs/CHANGELOG.md](archive/pre-fase-1.1/docs/CHANGELOG.md).

---

## [Não publicado]

Fases 1, 1.1 e 1.2. A Fase 1.2 criou a fundação executável, testada localmente com dados fictícios (relatório: `docs/reports/fase-1.2-fundacao.md`); nada foi commitado.

### Adicionado

- FR-ADMIN-003, FR-INT-003, FR-USER-001 — tela **Configurações** (`/configuracoes`, item na barra lateral) com abas `?tab=`: Perfil (`PATCH /v1/users/me`), Empresa (site em `GET/PATCH /v1/organizations/current`; nome comercial, apresentação e regiões editam o rascunho do agente pelas rotas de FR-ADMIN-002, sem segundo cadastro), Catálogo comercial (UI de `GET/PUT /v1/settings/commercial-catalog`) e WhatsApp (estado, passo a passo do servidor no modo simulado, avisos de risco do Baileys e, com sessão real habilitada, conexão por QR Code ou código de pareamento). Backend: `GET/POST /v1/messaging/whatsapp/pairing` e `POST /v1/messaging/whatsapp/logout` (owner/admin, auditados, idempotentes no POST, `Cache-Control: no-store`, QR/código nunca logados nem persistidos). Gateway: `pairing_expires_at` no status e novo pareamento permitido durante `qr_pending`/`pairing_code_pending`. Migration aditiva `20261118230200_settings` (`core.organizations.website`). Frontend: `qrcode-generator` 2.0.4 (QR gerado no navegador). Conversas: "Conectar WhatsApp" passa a levar a Configurações → WhatsApp.
- FR-PROS-007 — prospecção gratuita com OpenStreetMap (`PLACES_PROVIDER=osm`): `OsmPlacesClient` (Nominatim com 1 req/s e cache; Overpass `nwr(around)` com 429/504 tratados), tabela segmento → tags OSM com sinônimos pt-BR e busca por nome para nicho livre, `place_id` `osm:node/…`, custo 0 com teto diário mantido, detalhes sem custo, conteúdo ODbL fora da retenção da Google (revalidação em 30 dias). Contrato aditivo: `source` (`google_places` | `openstreetmap`) em `LeadCandidate` e na estimativa/execução de `ProspectingSearch`. Migration aditiva `20261118230000_osm_provider` (`contact_address_source = OPENSTREETMAP`). Frontend: mapa Leaflet + tiles OSM (`leaflet` 1.9.4, `react-leaflet` 5.0.0) quando a fonte é OSM ou não há chave Google, bloqueio do mapa Google só para conteúdo Google, avisos "Fonte: OpenStreetMap (dados abertos, sem custo)" e campo Segmento em combobox com nichos sugeridos.
- FR-LEAD-006 — importação de leads por CSV no CRM: `POST /v1/leads/imports/preview` (separador, encoding UTF-8/Windows-1252, cabeçalho, mapeamento sugerido; nada gravado) e `POST /v1/leads/imports` (empresa + lead `NEW`, `lead_sources.source = csv_import`, deduplicação global e no arquivo, supressão respeitada, idempotente, relatório sem dado pessoal, auditoria `leads.import.completed`). Migration aditiva `20261118230100_lead_import` (tabela `prospecting.lead_imports`, `lead_sources.lead_import_id`, `lead_sources.expires_at` nulo para dado próprio). Diálogo "Importar CSV" no CRM (arquivo, arrastar e soltar ou colar). Exemplo fictício: `docs/reports/fase-1.4/csv-import/exemplo.csv`.
- Fase 1.3 (relatório consolidado: `docs/reports/fase-1.3/RELATORIO-FINAL.md`): jornada E2E de 14 passos com indisponibilidade e recuperação (`backend/test/journey.int.ts`); Segurança P0 (opt-out determinístico, histórico seguro na IA, validador comercial); trava `PLACES_REAL_CALLS_ENABLED` e retenção do conteúdo da Places; Dashboard analytics (`/v1/analytics/*`); refinamento de UI/UX; READMEs com diagramas do AI Engine e do gateway WhatsApp.
- Fase 1.2: `frontend/` (6 telas), `backend/` (NestJS modular + prospecção com deduplicação global FR-LEAD-005), `backend/gateways/whatsapp/` (modo simulado), `database/` (`@fareja/database`, migration `20261118045338_init`), `ai_engine/` (FastAPI + Ollama local + txtai), `docker/` (compose + Dockerfiles), `.github/workflows/ci.yml`, `graphify-out/`.
- Fase 1.2: requisitos FR-LEAD-005 e FR-STUDIO-002; contratos de sessão, conversa simulada, sugestão da IA, status da IA e Studio.

- Contratos v1 em `docs/contracts/`: JSON Schemas de `LeadCandidate`, `ProspectingSearch`, `LeadStatus`, `ConversationState`, `AgentAction`, `AIClassification`, `SuggestedReply`, `HumanHandoff` e `ProblemDetails`, mais OpenAPI do backend e do AI Engine (Fase 1.1, 2026-11-18).
- Matriz de rastreabilidade `docs/spec/rastreabilidade.md` com IDs por domínio (`FR-PROS-001` etc.), NFR, telas e entidades canônicas.
- Plano da fundação técnica `docs/spec/plano-fundacao.md` com versões selecionadas, estrutura, containers, comandos planejados e tarefas por agente.
- Arquivo das versões anteriores dos 14 documentos em `docs/archive/pre-fase-1.1/`.


### Alterado

- Os 14 documentos de especificação foram reescritos com conteúdo do Fareja.AI, preservando número, nível e ordem dos títulos (relatório em `docs/reports/fase-1.1-estrutura.md`).
- ADR-01 a ADR-06 e ADR-10 passam a "Aceita (planejamento)"; ADR-13 a ADR-80 marcadas PENDENTE como posições legadas.
- `CLAUDE.md`: regra de delegação de modelos (somente Opus e Sonnet; Fable e Haiku proibidos salvo pedido explícito).


### Removido

- Referências ao produto de origem do template, à pasta de originais que não existe no repositório e a caminhos de monorepo inexistentes.
- Variável `PROSPECTING_BASE_URL`: a prospecção passou a ser módulo do backend (ADR-04).


### Corrigido

- IDs de requisito divergentes entre PRD e SDD unificados no formato por domínio (mapeamento dos IDs antigos em `docs/spec/rastreabilidade.md`); seção 3.16 duplicada do SDD passou a 3.17 Analytics.
- Números ADR-49 a ADR-52 duplicados na estrutura-base: segundas ocorrências renumeradas para ADR-77 a ADR-80.


### Depreciado

Nada depreciado nesta entrada.


### Corrigido

PENDENTE — posição 1 da estrutura-base para "Corrigido"; sem mudança registrada.


### Segurança

- Contrato do AI Engine sem endpoint de envio de mensagens e sem aceitar URL de provedor (proteção contra SSRF).


### Adicionado

PENDENTE — posição 2 da estrutura-base para "Adicionado"; sem mudança registrada.


### Corrigido

PENDENTE — posição 3 da estrutura-base para "Corrigido"; sem mudança registrada.


### Adicionado

PENDENTE — posição 4 da estrutura-base para "Adicionado"; sem mudança registrada.


### Alterado

PENDENTE — posição 5 da estrutura-base para "Alterado"; sem mudança registrada.


### Adicionado

PENDENTE — posição 6 da estrutura-base para "Adicionado"; sem mudança registrada.


### Alterado

PENDENTE — posição 7 da estrutura-base para "Alterado"; sem mudança registrada.


### Corrigido

PENDENTE — posição 8 da estrutura-base para "Corrigido"; sem mudança registrada.


### Removido

PENDENTE — posição 9 da estrutura-base para "Removido"; sem mudança registrada.


### Segurança

PENDENTE — posição 10 da estrutura-base para "Segurança"; sem mudança registrada.


### Corrigido

PENDENTE — posição 11 da estrutura-base para "Corrigido"; sem mudança registrada.


### Alterado

PENDENTE — posição 12 da estrutura-base para "Alterado"; sem mudança registrada.


### Corrigido

PENDENTE — posição 13 da estrutura-base para "Corrigido"; sem mudança registrada.


### Adicionado

PENDENTE — posição 14 da estrutura-base para "Adicionado"; sem mudança registrada.


### Segurança

PENDENTE — posição 15 da estrutura-base para "Segurança"; sem mudança registrada.


### Alterado

PENDENTE — posição 16 da estrutura-base para "Alterado"; sem mudança registrada.


### Segurança

PENDENTE — posição 17 da estrutura-base para "Segurança"; sem mudança registrada.


### Corrigido

PENDENTE — posição 18 da estrutura-base para "Corrigido"; sem mudança registrada.


### Alterado

PENDENTE — posição 19 da estrutura-base para "Alterado"; sem mudança registrada.


### Removido

PENDENTE — posição 20 da estrutura-base para "Removido"; sem mudança registrada.


## [0.0.0] - 2026-11-18

Criação do repositório.

### Adicionado

- `README.md` inicial (commit `2c9a06d`, "Initial commit").


### Alterado

Nenhuma alteração nesta versão.


### Removido

Nenhuma remoção nesta versão.


## Convenções

- Uma entrada só descreve mudança verificável no repositório, com arquivo ou commit.
- Categorias: Adicionado, Alterado, Depreciado, Removido, Corrigido, Segurança.
- Requisitos e decisões são citados por ID (`FR-…`, `ADR-…`), definidos em `docs/spec/rastreabilidade.md` e `docs/DECISIONS.md`.
- Funcionalidade só entra como "Adicionado" depois de testada.
