# Rastreabilidade — Fareja.AI

> **Fonte única dos identificadores** de requisitos (FR/NFR), telas (SCR), entidades e testes planejados. Os demais documentos citam estes IDs e não redefinem requisitos. Status: proposta v1 (Fase 1.1, 2026-11-18). Nada aqui está implementado; IDs de teste são **planejados**.

Cadeia: **Requisito ⇄ Tela ⇄ Entidade ⇄ Endpoint ⇄ Teste ⇄ Critério de aceite.** Endpoints são definidos em [`../contracts/openapi.backend.v1.yaml`](../contracts/openapi.backend.v1.yaml) e [`../contracts/openapi.ai-engine.v1.yaml`](../contracts/openapi.ai-engine.v1.yaml); tipos em [`../contracts/README.md`](../contracts/README.md).

## Convenções

- Requisito funcional: `FR-<DOMÍNIO>-<NNN>`. Domínios: `AUTH`, `USER`, `ACCESS`, `PROS`, `LEAD`, `CAMP`, `CRM`, `MSG`, `NOTIF`, `COMP`, `AI`, `STUDIO`, `ADMIN`, `INT`, `EVT`, `SRCH`, `ANALYTICS`.
- Requisito não funcional: `NFR-<NNN>`.
- Tela: `SCR-<NNN>`. Teste planejado: `T-<DOMÍNIO>-<NNN>`.
- Prioridade: **Deve** (MVP), **Pode** (MVP se houver capacidade), **Pós-MVP**.
- Endpoints sem prefixo de serviço são do backend; `ai:` indica o AI Engine interno.

## Requisitos funcionais

| ID | Requisito | Prioridade | Telas | Entidades | Endpoints | Testes (planejados) | Critério de aceite |
|---|---|---|---|---|---|---|---|
| FR-AUTH-001 | Login, sessão e logout com provedor de identidade a definir | Deve | SCR-001 | core.users | `GET /v1/health`, `POST /v1/auth/login`, `POST /v1/auth/dev-login`, `POST /v1/auth/logout`, `GET /v1/auth/session` | T-AUTH-001 integração | Sessão inválida retorna 401; nenhuma rota de negócio acessível sem sessão |
| FR-AUTH-002 | Criar organização no primeiro acesso; criador vira `owner` | Deve | SCR-001 | core.organizations, core.memberships | `POST /v1/organizations` | T-AUTH-002 integração | Usuário sem organização é levado ao onboarding; owner único criado |
| FR-AUTH-003 | Convidar membro com papel | Deve | SCR-070 | core.memberships | `GET /v1/organizations/current/members`, `POST /v1/organizations/current/members` | T-AUTH-003 integração | Somente owner/admin convidam; `sales`/`viewer` recebem 403 |
| FR-USER-001 | Perfil comercial do usuário (nome, assinatura de mensagem) | Deve | SCR-070 | core.users | `GET /v1/auth/session`, `PATCH /v1/users/me` (nome de exibição) | T-USER-001 integração (`backend/test/settings.int.ts`) + componente (`ConfiguracoesPage.test.tsx`) | Qualquer papel altera só o próprio nome (2–120); e-mail só leitura. **PENDENTE:** assinatura de mensagem editável |
| FR-ACCESS-001 | RBAC `owner`/`admin`/`sales`/`viewer` aplicado no backend | Deve | todas | core.memberships | todas | T-ACCESS-001 contrato | Matriz de permissões do SDD §2.2 coberta por testes negativos |
| FR-ACCESS-002 | Isolamento por organização em toda leitura e escrita | Deve | todas | todas com `organization_id` | todas | T-ACCESS-002 integração (IDOR) | Acesso a recurso de outra organização retorna 404 |
| FR-ACCESS-003 | Auditoria de ações sensíveis (transições, handoff, supressão, chaves) | Deve | SCR-070 | core.audit_log | — | T-ACCESS-003 integração | Cada ação sensível gera evento com ator, alvo e `requestId` |
| FR-PROS-001 | Buscar empresas por segmento, cidade e raio via Places API (New), em job | Deve | SCR-010, SCR-011 | prospecting.search_runs | `POST /v1/prospecting/searches`, `GET /v1/prospecting/searches/{runId}` | T-PROS-001 contrato (Places mockada) | Execução assíncrona; nenhuma chamada real em testes |
| FR-PROS-002 | Estimar chamadas e custo antes de executar; tetos por busca e por organização/dia | Deve | SCR-010 | prospecting.search_runs, core.app_settings | `POST /v1/prospecting/estimates` | T-PROS-002 unit | Execução sem estimativa válida retorna 409; teto atingido gera `BUDGET_EXCEEDED`. Confirmação manual na tela só para fonte com custo (Google Places); fontes sem custo (osm, maps_scraper, simulada) estimam e executam no mesmo clique (2026-11-19) |
| FR-PROS-003 | Registrar proveniência: fonte, `place_id`, field mask, data e expiração | Deve | SCR-012 | prospecting.lead_sources, prospecting.companies | `GET /v1/prospecting/searches/{runId}/candidates` | T-PROS-003 unit | Todo candidato tem `fields_requested`, `fetched_at` e `expires_at` |
| FR-PROS-004 | Resultados em mapa Google com marcadores, seleção, filtros e painel lateral | Deve | SCR-011, SCR-012 | prospecting.companies | `GET /v1/prospecting/searches/{runId}/candidates` | T-PROS-004 componente | Dados da Places só aparecem em mapa Google com atribuição; dados do OpenStreetMap (FR-PROS-007) aparecem sempre, em mapa Leaflet com "© OpenStreetMap contributors" |
| FR-PROS-005 | Presença digital sob demanda: Place Details dos selecionados + verificação HTTP própria do site | Deve | SCR-012 | prospecting.companies | `POST /v1/prospecting/candidates/{placeId}/details` | T-PROS-005 unit + segurança (SSRF) | Details só para candidatos selecionados; verificação HTTP bloqueia IPs privados |
| FR-PROS-006 | Buscas salvas e histórico de execuções | Pode | SCR-013 | prospecting.search_runs | `GET /v1/prospecting/searches` | T-PROS-006 integração | Reexecução exige nova estimativa |
| FR-PROS-007 | Fonte gratuita OpenStreetMap (`PLACES_PROVIDER=osm`): Nominatim + Overpass, segmento → tags OSM com sinônimos pt-BR, nicho livre por nome; mapa Leaflet com atribuição | Deve | SCR-010, SCR-011, SCR-012 | prospecting.companies, prospecting.lead_sources (`source=openstreetmap`) | `POST /v1/prospecting/estimates`, `GET /v1/prospecting/searches/{runId}/candidates` (`source`), `POST /v1/prospecting/candidates/{placeId}/details` (`osm:...`) | T-PROS-007 unit (`osm-places.client.spec.ts`, fetch mockado) + integração (`prospecting-osm.int.ts`) + componente (`segment-combobox.test.tsx`) | Custo 0 e teto diário de chamadas mantido; detalhes OSM fora do teto; conteúdo OSM (ODbL) não é apagado pela retenção da Google; nenhum teste chama a internet |
| FR-PROS-008 | Fonte opcional Google Maps por coleta automatizada **não oficial** (`PLACES_PROVIDER=maps_scraper`, serviço local `backend/gateways/maps-scraper`, motor do google-maps-scraper-kit, MIT): cidade inteira (padrão) ou bairro a bairro (desligado por padrão), e-mails/redes e avaliações opcionais por busca, progresso por etapas e registro "Ao vivo", score-site-v1 com temperatura quente/morno/frio; aviso de termos do Google na UI | Pode | SCR-010, SCR-011, SCR-012 | prospecting.search_runs (`options`, `progress`), prospecting.companies (`scraped_extras`), prospecting.lead_sources (`source=maps_scraper`) | `GET /v1/prospecting/source`, `POST /v1/prospecting/estimates` (`mode`, `enrich_contacts`, `read_reviews`, `scraper_quota`), `GET /v1/prospecting/searches/{runId}` (`progress`, `request`), `GET /v1/prospecting/searches/{runId}/candidates` (`temperature`, `extras`) | T-PROS-008 unit (`maps-scraper.client.spec.ts`, fetch mockado; `score-site.spec.ts`) + integração com serviço falso (`prospecting-maps-scraper.int.ts`) + serviço (`backend/gateways/maps-scraper`, `pytest`) + componente (`scraper.test.tsx`) | Contenção configurável (padrão: 6 buscas/dia/organização, 40 resultados, 5 min entre buscas, 1 por vez, pausa de 6 h após captcha/bloqueio); conteúdo do Google Maps com a mesma retenção do conteúdo Google (place_id fica); job apagado no serviço após ingerir; dedup por place_id; nenhum teste faz scraping real; ADR de risco assumido pelo dono (ratificação com Jhonata PENDENTE) |
| FR-LEAD-001 | Importar candidatos como leads, deduplicando por `place_id` na organização | Deve | SCR-014 | prospecting.leads, prospecting.companies | `POST /v1/prospecting/searches/{runId}/import` | T-LEAD-001 integração | Importar duas vezes o mesmo `place_id` não cria duplicata |
| FR-LEAD-002 | Score explicável com regras versionadas; ausência de site é sinal, não filtro | Deve | SCR-020, SCR-021 | prospecting.companies (score do candidato), crm.lead_scores (histórico após importação), crm.lead_qualifications | `GET /v1/leads/{leadId}` | T-LEAD-002 unit (golden) | Score tem `score_breakdown` e `rules_version`; empresa com site não é descartada |
| FR-LEAD-003 | Tabela de leads com tags, notas, filtros e ordenação | Deve | SCR-020 | prospecting.leads, crm.notes | `GET /v1/leads`, `PATCH /v1/leads/{leadId}`, `PATCH /v1/leads/{leadId}/name`, `POST /v1/leads/{leadId}/name/dismiss-review` | T-LEAD-003 componente | Filtros por status e tag; PATCH não altera status |
| FR-LEAD-004 | Ciclo de vida `LeadStatus` com transições validadas e histórico | Deve | SCR-021, SCR-022 | prospecting.leads, crm.stage_history, core.enums | `POST /v1/leads/{leadId}/transitions` | T-LEAD-004 unit (FSM) | Toda transição fora da tabela de [contratos](../contracts/README.md#leadstatus) retorna 409 |
| FR-LEAD-005 | Deduplicação global: empresa já prospectada (lead salvo, abordada, em negociação, proposta recusada, cliente ou não contato) não reaparece como nova em buscas posteriores, em qualquer nicho, cidade ou campanha | Deve | SCR-011, SCR-012, SCR-014 | prospecting.companies, prospecting.search_run_results, prospecting.company_match_reviews, core.contact_suppressions | `GET /v1/prospecting/searches/{runId}/candidates` | T-LEAD-005 integração (mesma cidade, outro nicho, outra cidade, perdido, cliente, opt-out, buscas simultâneas, identidade incerta, organizações separadas) | Lista padrão só com empresas novas, com contagem e motivo das filtradas; identidade incerta nunca unifica sozinha; não contato bloqueia qualquer campanha futura |
| FR-LEAD-006 | Importar leads de CSV do próprio usuário (arquivo ou texto colado) com mapeamento de colunas: prévia sem gravação, normalização de telefone E.164, sinal "sem site"/"só rede social", deduplicação global (FR-LEAD-005) e no arquivo, supressão respeitada | Deve | SCR-020 | prospecting.lead_imports, prospecting.companies, prospecting.leads, prospecting.lead_sources (`source = csv_import`), crm.notes, core.contact_suppressions | `POST /v1/leads/imports/preview`, `POST /v1/leads/imports` | T-LEAD-006 unit (parser, telefone, mapeamento) + integração (prévia, importação, duplicata, supressão, idempotência, RBAC, organizações separadas) | Lead entra `NEW` sem permissão de contato; contato suprimido nunca vira lead; reenviar o mesmo arquivo não duplica; identidade incerta vai para revisão sem gravar; relatório e log sem dado pessoal; arquivo não é gravado |
| FR-CAMP-001 | Campanha diária: seleção "top N por nicho" pelo score com exclusões obrigatórias (supressão/opt-out, DO_NOT_CONTACT, cliente WON, conversa em humano, recontato < N dias, outra campanha viva, sem celular E.164 BR); **envio** só com lead `CONTACT_ALLOWED` e sem supressão. **Implementado (2026-11-19).** Divergência registrada: a *seleção* aceita NEW/RESEARCHED/QUALIFIED por decisão do dono; o lead chega a CONTACT_ALLOWED só na aprovação (FR-CAMP-002) | Deve | SCR-023 | crm.campaigns, crm.campaign_leads | `GET /v1/campaigns`, `POST /v1/campaigns`, `POST /v1/campaigns/preview`, `GET /v1/campaigns/{campaignId}` | T-CAMP-001 unit (`campaign-rules.spec.ts`) + integração (`backend/test/campaigns.int.ts`) + componente (`CampanhasPage.test.tsx`) | Lead inelegível fica fora com motivo contado; isolamento entre organizações (404) |
| FR-CAMP-002 | Rascunhos por IA local (Ollama via AI Engine, `ai: POST /v1/outreach-draft`), um texto diferente por lead, em primeira pessoa e assinado pelo nome do Perfil; IA fora → modelo com variáveis, marcado para revisão; revisão humana obrigatória com base legal explícita (interesse legítimo B2B, justificativa auditada por lead). **Implementado (2026-11-19)** | Deve | SCR-023 | crm.campaign_leads, ai.ai_runs (`CAMPAIGN_DRAFT`), core.contact_permissions | `POST /v1/campaigns/{campaignId}/drafts`, `PATCH /v1/campaigns/{campaignId}/leads/{campaignLeadId}`, `POST /v1/campaigns/{campaignId}/approval` | T-CAMP-002 integração (`campaigns.int.ts`) + `ai_engine/tests/unit/test_outreach.py` | Campanha sem aprovação não pode ser agendada; texto com link, sem opção de sair ou com preço/prazo/desconto fora do catálogo não é aprovado |
| FR-CAMP-003 | Envio pelo worker, um por vez por organização, dentro das janelas (fuso da organização), do teto diário (dividido entre janelas) e do intervalo mínimo, pelo caminho de envio existente (AUTOMATIC: autorização assinada + reconfirmação); pausa automática por falhas/opt-outs no dia ou WhatsApp desconectado; modo manual (copiar e marcar enviado). **Implementado (2026-11-19)** | Deve | SCR-023 | crm.campaigns, crm.campaign_leads, messaging.messages, core.audit_log | `POST /v1/campaigns/{campaignId}/schedule`, `POST /v1/campaigns/{campaignId}/pause`, `POST /v1/campaigns/{campaignId}/resume`, `POST /v1/campaigns/{campaignId}/leads/{campaignLeadId}/manual-sent` | T-CAMP-003 unit (`planSend`) + integração com gateway falso (`campaigns.int.ts`) | Envios respeitam limites; reagendar é idempotente; nada falhado é reenviado |
| FR-CRM-001 | Funil kanban de oportunidades | Deve | SCR-022 | crm.opportunities, crm.stage_history | `GET /v1/opportunities`, `POST /v1/opportunities`, `PATCH /v1/opportunities/{opportunityId}/stage` | T-CRM-001 componente + integração | Mover cartão registra histórico |
| FR-CRM-002 | Atividades e notas por oportunidade | Deve | SCR-021 | crm.activities, crm.notes | `POST /v1/opportunities/{opportunityId}/activities` | T-CRM-002 integração | Atividade tem autor e data |
| FR-CRM-003 | Propostas com valores informados por humano | Deve | SCR-024 | crm.proposals | `POST /v1/opportunities/{opportunityId}/proposals` | T-CRM-003 unit | Proposta exige valor humano; IA não preenche preço |
| FR-CRM-004 | Proposta montada do catálogo (pacotes, "o que inclui", preço, prazo, pagamento, validade, observações) em PDF A4 com a marca, numeração por organização e ano (`PROP-AAAA-NNNN`), mensagem curta para WhatsApp e status DRAFT → SENT → ACCEPTED/REJECTED | Deve | SCR-021, SCR-024 | crm.proposals (`number`, `details`, `sent_at`), crm.document_sequences | `GET /v1/proposals/catalog-options`, `POST /v1/proposals`, `GET /v1/proposals/{proposalId}`, `GET /v1/proposals/{proposalId}/pdf`, `PATCH /v1/proposals/{proposalId}/status` | T-CRM-004 unit (`backend/src/modules/documents/documents.spec.ts`) + integração (`backend/test/documents.int.ts`) + componente (`frontend/src/ui/pages/Documentos/DocumentosPage.test.tsx`) | Preço do catálogo ou digitado por humano (item livre); desconto só dentro de `discount_policy`; cliente = nome confirmado ou digitado (nada da Google); mensalidade fora do total; parcelas somam o total; numeração única sob concorrência; oportunidade INTERESTED → PROPOSAL |
| FR-CRM-005 | Contrato de prestação de serviços de criação de site (modelo pt-BR, **MODELO — revisar com advogado antes de usar**) gerado da proposta aceita, campos editáveis, emissão com PDF guardado + SHA-256 + versão + data + autor, RASCUNHO → EMITIDO → ASSINADO (PDF assinado opcional) → CANCELADO | Deve | SCR-021, SCR-025 | crm.contracts, crm.contract_versions, crm.document_sequences | `POST /v1/proposals/{proposalId}/contracts`, `GET/PATCH /v1/contracts/{contractId}`, `POST /v1/contracts/{contractId}/issue`, `GET /v1/contracts/{contractId}/pdf`, `POST /v1/contracts/{contractId}/sign`, `GET /v1/contracts/{contractId}/signed-pdf`, `POST /v1/contracts/{contractId}/cancel` | T-CRM-005 unit + integração (`backend/test/documents.int.ts`) + componente | Versão emitida imutável (trigger bloqueia UPDATE/DELETE), contrato emitido nunca apagado (trigger), alteração gera nova versão, auditoria em criação/alteração/emissão/assinatura/cancelamento sem dados do cliente, emissão idempotente; sales+ emitem, assinam e cancelam |
| FR-CRM-006 | Página Documentos (`/documentos`): propostas e contratos da organização com filtros por tipo, status e cliente; lista por cliente na gaveta do lead | Deve | SCR-025, SCR-021 | crm.proposals, crm.contracts | `GET /v1/documents` | T-CRM-006 integração + componente | Nunca traz PDFs na lista; isolamento por organização. **PENDENTE:** paginação (até 200 de cada tipo) |
| FR-MSG-001 | Inbox de conversas com estado | Deve | SCR-030 | messaging.conversations, messaging.conversation_members | `GET /v1/conversations`, `POST /v1/conversations`, `GET /v1/conversations/{conversationId}/messages` | T-MSG-001 componente | Filtro por `ConversationState` |
| FR-MSG-002 | Ingestão idempotente de mensagens recebidas | Deve | SCR-031 | messaging.messages | webhook do gateway (PENDENTE, ADR-07) | T-MSG-002 integração | Mesmo `external_message_id` processado uma vez |
| FR-MSG-003 | Handoff humano atômico; IA não responde após handoff | Deve | SCR-031 | messaging.handoffs, messaging.conversations | `POST /v1/conversations/{conversationId}/handoff`, `.../handoff/accept`, `POST /v1/conversations/{conversationId}/automation` | T-MSG-003 unit + e2e | Nenhum envio automático em `HUMAN_PENDING`/`HUMAN_ACTIVE` |
| FR-MSG-004 | Envio somente pelo backend após política (estado, autorização, supressão, aprovação) | Deve | SCR-031 | messaging.messages, messaging.delivery_events | `POST /v1/conversations/{conversationId}/messages`, `POST /v1/messages/{messageId}/send-review` | T-MSG-004 unit (motor de decisão); `backend/test/send-reliability.int.ts` (Fase 1.4) | Regras do [motor de decisão](../contracts/README.md#agentaction--motor-de-decisão-do-backend) cobertas uma a uma. Fase 1.4: envio sem confirmação nunca é reenviado nem marcado FAILED sem prova; vira `OUTCOME_UNKNOWN` e revisão humana (send-review), que libera a trava da conversa |
| FR-NOTIF-001 | Notificação in-app de handoff, Ollama indisponível e falha de fila | Deve | SCR-002, SCR-030 | messaging.notifications | `GET /v1/notifications` | T-NOTIF-001 integração | Handoff notifica o responsável em até um ciclo de fila |
| FR-NOTIF-002 | Notificação por e-mail e push | Pós-MVP | SCR-070 | messaging.push_subscriptions | PENDENTE | PENDENTE | PENDENTE: canal e provedor não decididos |
| FR-COMP-001 | Registrar permissão de contato com evidência e base legal | Deve | SCR-021, SCR-071 | core.contact_permissions | `POST /v1/compliance/permissions` | T-COMP-001 unit | `CONTACT_ALLOWED` exige permissão registrada |
| FR-COMP-002 | Opt-out permanente aplicado antes de qualquer envio | Deve | SCR-071 | core.contact_suppressions | `GET /v1/compliance/suppressions`, `POST /v1/compliance/suppressions` | T-COMP-002 unit + e2e | Nenhum envio após opt-out; supressão não tem exclusão |
| FR-COMP-003 | Retenção: expiração do conteúdo do Google e de dados pessoais | Deve | SCR-071 | prospecting.lead_sources, prospecting.companies | job interno | T-COMP-003 integração | Job remove ou recarrega campos vencidos; prazo exato PENDENTE (ADR-04) |
| FR-AI-001 | Configurar Ollama por variável de ambiente e testar conexão | Deve | SCR-032 | core.app_settings | `GET /v1/ai/status`, `POST /v1/ai/providers/test`, `ai: POST /v1/providers/check` | T-AI-001 segurança (SSRF) | Endpoint não aceita URL do cliente |
| FR-AI-002 | Classificar intenção e objeções (`AIClassification`) | Deve | SCR-031, SCR-035 | ai.ai_runs | `ai: POST /v1/classify` | T-AI-002 pytest golden | Saída sempre válida no schema; inválida vira HANDOFF no backend |
| FR-AI-003 | Sugerir resposta com citações do playbook (`SuggestedReply`) | Deve | SCR-031 | ai.ai_runs | `POST /v1/conversations/{conversationId}/suggestions`, `ai: POST /v1/suggest-reply` | T-AI-003 pytest golden | Preço fora do catálogo gera `PRICE_NOT_IN_CATALOG` |
| FR-AI-004 | Base de conhecimento e playbooks versionados indexados no txtai | Deve | SCR-033, SCR-034 | ai.knowledge_documents | `GET /v1/knowledge/documents`, `POST /v1/knowledge/documents`, `ai: POST /v1/knowledge/index` | T-AI-004 pytest | Índice persiste após reinício do container |
| FR-AI-005 | Simulador e avaliação de conversas com cenários de regressão | Deve | SCR-035, SCR-036 | ai.training_scenarios, ai.ai_runs | `POST /v1/ai/simulations`, `POST /v1/conversations/{conversationId}/simulated-inbound`, `ai: POST /v1/simulations/run` | T-AI-005 pytest | Cenários críticos (handoff, opt-out, preço) passam 100% |
| FR-AI-006 | Prompt de sistema universal em 4 seções (identidade, contexto da organização, comportamento, regras globais) e carimbo de versão por execução (template, políticas, config da org, modelo, ids do conhecimento recuperado, run id) | Deve | SCR-031, SCR-035 | ai.agent_configs, ai.ai_runs (`prompt_template_version`, `org_config_version`, `prompt_meta`) | `ai: POST /v1/classify`, `ai: POST /v1/suggest-reply`, `ai: POST /v1/simulations/run` (campo `agent_config`; saída `prompt_meta`, schemas `OrganizationAgentConfig`/`PromptRunMeta`) | T-AI-006 pytest (`ai_engine/tests/unit/test_prompting.py`, `test_prompt_runtime.py`) + integração (`backend/test/agent-config.int.ts`) | Identidade e regras idênticas entre organizações; texto da organização só como dado; config de outra org → 422; toda execução grava o carimbo em `ai_runs`; `PROMPT_TEMPLATE=legacy` é o padrão até a medição ao vivo |
| FR-STUDIO-001 | Instanciar template próprio/licenciado e exportar código | Pós-MVP | SCR-040–SCR-046 | studio.* | PENDENTE | PENDENTE | PENDENTE: fora do MVP; contratos preparados depois |
| FR-STUDIO-002 | Associar oportunidade ganha a um template próprio/licenciado, criando o projeto de site do cliente (sem editor) | Deve | SCR-040 | studio.template_catalog, studio.client_sites | `GET /v1/studio/templates`, `GET /v1/studio/projects`, `POST /v1/studio/projects` | T-STUDIO-002 integração | Só oportunidade ganha gera projeto; criação idempotente; editor e exportação continuam em FR-STUDIO-001 |
| FR-ADMIN-001 | Configurações da organização: identidade comercial, catálogo de serviços e preços informados por humano, tabela de preços da Places | Deve | SCR-070, SCR-071 | core.app_settings | `GET /v1/settings/commercial-catalog`, `PUT /v1/settings/commercial-catalog` (schema `CommercialCatalog`); identidade comercial e tabela da Places: PENDENTE | T-ADMIN-001 integração (`backend/test/commercial-catalog.int.ts`) | Somente owner/admin alteram; catálogo ausente/inválido não autoriza serviço nem preço (falha fechada) |
| FR-ADMIN-002 | Onboarding do agente em 6 etapas (organização, serviços, cliente ideal, oferta e diferenciais, identidade do agente, simulação e ativação) com versões imutáveis | Deve | SCR-031, SCR-035 (tela PENDENTE) | ai.agent_configs, ai.training_scenarios, ai.ai_runs | `GET /v1/organizations/current/agent-config`, `PUT /v1/organizations/current/agent-config/draft/{step}`, `POST /v1/organizations/current/agent-config/draft/simulations`, `GET /v1/organizations/current/agent-config/versions/{version}/simulation`, `POST /v1/organizations/current/agent-config/draft/activate`, `POST /v1/organizations/current/agent-config/versions/{version}/restore`; catálogo e condições por `PUT /v1/settings/commercial-catalog` | T-ADMIN-002 integração (`backend/test/agent-config.int.ts`) + unit (`agent-config.schema.spec.ts`) | owner/admin editam, simulam, ativam e restauram; sales lê; viewer 403; ativar exige 100% dos cenários críticos para a versão e a revisão do catálogo e não liga resposta automática nem envia nada. **PENDENTE:** `handoff_triggers` da organização são gravados mas não têm detecção (não mudam decisão); tela do onboarding |
| FR-ADMIN-003 | Tela Configurações (`/configuracoes`): perfil, empresa (site, nome comercial, apresentação, regiões), catálogo comercial e WhatsApp em abas `?tab=` | Deve | SCR-070, SCR-071 | core.organizations (`website`), ai.agent_configs, core.app_settings | `GET /v1/organizations/current`, `PATCH /v1/organizations/current` (site); nome/apresentação/regiões pelas rotas de FR-ADMIN-002 (rascunho do agente, fonte única); catálogo pelas de FR-ADMIN-001 | T-ADMIN-003 integração (`backend/test/settings.int.ts`) + componente (`frontend/src/ui/pages/Configuracoes/ConfiguracoesPage.test.tsx`) | owner/admin editam; sales/viewer leem (viewer não vê o contexto do agente, 403 de FR-ADMIN-002); site só http/https até 2048. **PENDENTE:** tela de simular/ativar o rascunho do agente |
| FR-ADMIN-004 | Configurações → Marca e documentos (`?tab=marca`): logotipo PNG/JPG até 1 MB no banco e dados de emissão (razão social, nome fantasia, CNPJ/CPF, cidade/UF, e-mail, WhatsApp, site, Pix, cor principal) | Deve | SCR-072 | core.organization_brands | `GET /v1/settings/brand`, `PUT /v1/settings/brand`, `POST /v1/settings/brand/logo` | T-ADMIN-004 integração (`backend/test/documents.int.ts`) + componente (`frontend/src/ui/pages/Configuracoes/sections/marca.test.tsx`) | owner/admin editam; sales/viewer leem; logo validado pela assinatura (SVG recusado); auditoria só com nomes dos campos |
| FR-ADMIN-005 | Carga do material comercial do dono em desenvolvimento (`pnpm run seed:comercial`): catálogo de `docs/comercial/catalogo-fareja.json` e `pacotes.md`/`abordagem.md` na base de conhecimento | Deve | — | core.app_settings, ai.knowledge_documents | mesmos serviços de `PUT /v1/settings/commercial-catalog` e `POST /v1/knowledge/documents` (coleções `business_knowledge` e `niche_arguments`) | T-ADMIN-005 integração (`backend/test/documents.int.ts`) | Idempotente (sem revisão/versão nova se nada mudou); AI Engine fora → documento FAILED reindexado na próxima execução; só fora de produção |
| FR-INT-001 | Canal de mensagens via gateway substituível | Deve (interface) | SCR-071 | messaging.delivery_events, core.webhook_endpoints | `GET /v1/messaging/status` | PENDENTE | PENDENTE: provedor não decidido; nenhum envio real até decisão |
| FR-INT-003 | Conexão da sessão WhatsApp (Baileys) por QR Code ou código de pareamento, pelo dono/admin | Deve | SCR-071 | — (credencial só no gateway, cifrada) | `GET /v1/messaging/whatsapp/pairing`, `POST /v1/messaging/whatsapp/pairing`, `POST /v1/messaging/whatsapp/logout` (gateway: `/internal/v1/sessions/{sid}/status`, `/pairing`, `/logout`) | T-INT-003 unit (`whatsapp-connection.spec.ts`, gateway `session.test.ts` 2c) + integração (`backend/test/settings.int.ts`) + componente | owner/admin; outra organização 404; `MESSAGING_PROVIDER=simulated` ou gateway simulado → 409 `REAL_SESSION_DISABLED`; QR/código só na rota de pareamento com `Cache-Control: no-store`, nunca em log, banco, Redis, auditoria ou `/v1/messaging/status`; conectar não envia mensagem |
| FR-INT-002 | Chaves Google: servidor (Places, restrita por IP) e navegador (Maps JS, restrita por referrer) | Deve | SCR-071 | — (segredos fora do banco) | — | T-INT-002 revisão de segurança | Nenhuma chave em código, log ou commit |
| FR-EVT-001 | Outbox de eventos de domínio e jobs BullMQ idempotentes | Deve | — | core.domain_events | — | T-EVT-001 integração | Reprocessar evento não duplica efeito |
| FR-SRCH-001 | Busca global em leads, oportunidades e conversas | Pode | SCR-002 | — | PENDENTE | PENDENTE | PENDENTE: definir após MVP de listas |
| FR-ANALYTICS-001 | Painel com métricas derivadas de eventos reais | Deve | SCR-060 | core.domain_events, core.audit_log | `GET /v1/analytics/summary`, `GET /v1/analytics/timeseries`, `GET /v1/analytics/funnel`, `GET /v1/analytics/breakdowns` | T-ANALYTICS-001 integração | Nenhuma métrica fictícia; números reproduzíveis a partir de eventos |

## Requisitos não funcionais

Prioridade (proposta): todos os NFR são **Deve**, pois valem como restrição do MVP inteiro.

| ID | Requisito | Verificação |
|---|---|---|
| NFR-001 | Desktop, tablet e mobile sem overflow; WCAG 2.2 AA | axe + teste visual em 320/768/1280 px |
| NFR-002 | Desempenho e observabilidade: P95 de rotas críticas e latência de inferência medidos; metas após baseline | métricas com `requestId` |
| NFR-003 | Segurança: autenticação, isolamento por organização, auditoria | testes IDOR e de segredos |
| NFR-004 | Português do Brasil; i18n extensível | revisão de strings |
| NFR-005 | LGPD: base legal, retenção, opt-out e proteção de credenciais | testes FR-COMP-* |
| NFR-006 | Containers com healthcheck e dados persistentes | `docker compose ps` saudável; volumes nomeados |
| NFR-007 | IA governada: não decide envio, preço nem handoff | testes FR-MSG-004 e FR-AI-003 |
| NFR-008 | Testes automatizados em CI: unit, contrato, integração | pipeline verde |
| NFR-009 | Deploy reproduzível por imagem versionada | build determinístico |

## Telas

| ID | Tela | Módulo | Requisitos |
|---|---|---|---|
| SCR-001 | Login e onboarding | Visão geral | FR-AUTH-001, FR-AUTH-002 |
| SCR-002 | Dashboard | Visão geral | FR-ANALYTICS-001, FR-NOTIF-001, FR-SRCH-001 |
| SCR-010 | Nova busca (nicho + cidade; raio, teto e opções da coleta em "Opções avançadas"; estimativa) | Prospecção | FR-PROS-001, FR-PROS-002 |
| SCR-011 | Resultados em mapa e lista | Prospecção | FR-PROS-001, FR-PROS-004, FR-LEAD-005 |
| SCR-012 | Painel lateral da empresa | Prospecção | FR-PROS-003, FR-PROS-004, FR-PROS-005 |
| SCR-013 | Buscas salvas e histórico | Prospecção | FR-PROS-006 |
| SCR-014 | Importação e revisão de duplicados | Prospecção | FR-LEAD-001 |
| SCR-020 | Tabela de leads | CRM e vendas | FR-LEAD-002, FR-LEAD-003, FR-LEAD-006 |
| SCR-021 | Detalhe do lead | CRM e vendas | FR-LEAD-002, FR-LEAD-004, FR-CRM-002, FR-COMP-001 |
| SCR-022 | Funil kanban | CRM e vendas | FR-CRM-001, FR-LEAD-004 |
| SCR-023 | Campanhas (`/campanhas`: lista, criação com prévia por nicho, revisão e aprovação de rascunhos, painel do dia, pausar/retomar, envio manual) | CRM e vendas | FR-CAMP-001, FR-CAMP-002, FR-CAMP-003 |
| SCR-024 | Propostas | CRM e vendas | FR-CRM-003 |
| SCR-025 | Documentos | CRM e vendas (`/documentos`) | FR-CRM-004, FR-CRM-005, FR-CRM-006 |
| SCR-030 | Inbox de conversas | Agente de IA | FR-MSG-001, FR-NOTIF-001 |
| SCR-031 | Conversa com inspetor de IA e handoff | Agente de IA | FR-MSG-002, FR-MSG-003, FR-MSG-004, FR-AI-002, FR-AI-003 |
| SCR-032 | Provedor de IA (Ollama) | Agente de IA | FR-AI-001 |
| SCR-033 | Base de conhecimento | Agente de IA | FR-AI-004 |
| SCR-034 | Playbooks | Agente de IA | FR-AI-004 |
| SCR-035 | Simulador | Agente de IA | FR-AI-002, FR-AI-005 |
| SCR-036 | Avaliações e regressão | Agente de IA | FR-AI-005 |
| SCR-040–SCR-046 | Website Studio (7 telas; SCR-040 = biblioteca, preview e associação ao cliente) | Website Studio | FR-STUDIO-002 (SCR-040, MVP); FR-STUDIO-001 (demais telas, Pós-MVP) |
| SCR-050–SCR-051 | Projetos (lista e detalhe) | Projetos | Pós-MVP; requisito PENDENTE |
| SCR-060 | Painel de analytics | Analytics | FR-ANALYTICS-001 |
| SCR-070 | Organização, equipe e perfil | Configurações (`/configuracoes`, abas Perfil, Empresa, Catálogo) | FR-AUTH-003, FR-USER-001, FR-ACCESS-003, FR-ADMIN-001, FR-ADMIN-003 |
| SCR-071 | Integrações e compliance | Configurações (`/configuracoes?tab=whatsapp`) | FR-INT-001, FR-INT-002, FR-INT-003, FR-COMP-001, FR-COMP-002, FR-COMP-003, FR-ADMIN-001 |
| SCR-072 | Marca e documentos | Configurações (`/configuracoes?tab=marca`) | FR-ADMIN-004 |

Total: 31 telas (2 + 5 + 5 + 7 + 7 + 2 + 1 + 2), conforme SDD §9.

## Entidades (nomes canônicos)

Detalhe de campos e índices em [`../DATABASE.md`](../DATABASE.md). Schemas lógicos Postgres: `core`, `prospecting`, `crm`, `messaging`, `ai`, `studio` (uso de multiSchema no Prisma a validar na fundação).

| Schema | Entidades |
|---|---|
| core | organizations, users, sessions, memberships, audit_log, domain_events, webhook_endpoints, app_settings, contact_permissions, contact_suppressions, enums |
| prospecting | search_runs, search_run_results, companies, company_match_reviews, lead_sources, leads |
| crm | campaigns, campaign_leads, opportunities, stage_history, activities, notes, lead_scores, lead_qualifications, proposals |
| messaging | conversations, conversation_members, messages, notifications, push_subscriptions, handoffs, delivery_events |
| ai | ai_runs, knowledge_documents, training_scenarios |
| studio (Pós-MVP) | template_catalog, client_sites, site_exports, media_assets, deployments |

## Mapeamento de IDs legados

IDs usados nas versões anteriores dos documentos (arquivadas em [`../archive/pre-fase-1.1/`](../archive/pre-fase-1.1/)). Não devem mais ser citados fora desta tabela.

| ID legado | Origem | ID atual |
|---|---|---|
| FR-AUTH-01 | PRD | FR-AUTH-001, FR-AUTH-002, FR-AUTH-003 |
| FR-PROS-01 | PRD | FR-PROS-001 a FR-PROS-006 |
| FR-LEAD-01 | PRD | FR-LEAD-001 a FR-LEAD-004 |
| FR-CAMP-01 | PRD | FR-CAMP-001 a FR-CAMP-003 |
| FR-CRM-01 | PRD | FR-CRM-001 a FR-CRM-003 |
| FR-MSG-01 | PRD | FR-MSG-001 a FR-MSG-004 |
| FR-AI-01 | PRD | FR-AI-001 a FR-AI-006 |
| FR-COMP-01 | PRD | FR-COMP-001 a FR-COMP-003 |
| FR-STUDIO-01 | PRD | FR-STUDIO-001 |
| FR-ANALYTICS-01 | PRD | FR-ANALYTICS-001 |
| FR-01 | SDD §3.1 | FR-AUTH-* |
| FR-02 | SDD §3.2 | FR-USER-001 |
| FR-03 | SDD §3.3 | FR-ACCESS-* |
| FR-04 | SDD §3.4 | FR-PROS-* |
| FR-05 | SDD §3.5 | FR-LEAD-* |
| FR-06 | SDD §3.6 | FR-CAMP-* |
| FR-07 | SDD §3.7 | FR-CRM-* |
| FR-08 | SDD §3.8 | FR-MSG-* |
| FR-09 | SDD §3.9 | FR-NOTIF-* |
| FR-10 | SDD §3.10 | FR-COMP-* |
| FR-11 | SDD §3.11 | FR-AI-* |
| FR-12 | SDD §3.12 | FR-STUDIO-001 |
| FR-13 | SDD §3.13 | FR-ADMIN-001 |
| FR-14 | SDD §3.14 | FR-INT-* |
| FR-15 | SDD §3.15 | FR-EVT-001 |
| FR-16 | SDD §3.16 (duas ocorrências) | FR-SRCH-001; a segunda ocorrência passa a §3.17 Analytics (FR-ANALYTICS-001) |
| NFR-01..07 | PRD | NFR-001..007 (NFR-002 do PRD, P95, foi fundido ao NFR-002 do SDD, observabilidade) |
| NFR-01..09 | SDD | NFR-001..009 |
