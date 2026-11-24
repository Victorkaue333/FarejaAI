# Changelog — Fareja.AI

> Mudanças reais do Fareja.AI, no formato [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e [SemVer](https://semver.org/lang/pt-BR/).

> Versão anterior arquivada em [archive/pre-fase-1.1/docs/CHANGELOG.md](archive/pre-fase-1.1/docs/CHANGELOG.md).

---

## [Não publicado]

Fases 1, 1.1 e 1.2. A Fase 1.2 criou a fundação executável, testada localmente com dados fictícios (relatório: `docs/reports/fase-1.2-fundacao.md`); nada foi commitado.

### Adicionado

- Conversas: **favoritas, arquivadas, não lidas e apagar para mim** (2026-11-24, FR-MSG-005; migration aditiva `20261124100000_conversation_member_flags`, ainda não aplicada no banco local): chips "Não lidas" e "Favoritas" ao lado de "Todas" (o `?state=` e o link do Dashboard não mudam), pasta "Arquivadas" e menu por conversa (Favoritar/Arquivar). Tudo por pessoa (`messaging.conversation_members.favorited_at/archived_at`). Arquivada volta à lista quando chega mensagem ou há handoff pendente. "Apagar para mim" no menu do balão esconde só da pessoa (`messaging.message_hides`, auditoria `message.hidden`); a mensagem fica para histórico, opt-out e motor de decisão, e o contato continua vendo no WhatsApp. Rotas `PATCH /v1/conversations/{id}/preferences` e `DELETE /v1/conversations/{id}/messages/{messageId}`; lista e detalhe ganham `is_favorite`/`is_archived`.
- Prospecção: **buscar antes do intervalo mínimo** (2026-11-24, FR-PROS-008; aditivo, sem migration): o aviso do intervalo ganha contador ao vivo ("faltam 3:04") e, para owner/admin, "Buscar mesmo assim" com confirmação. `POST /v1/prospecting/estimates` aceita `skip_interval` (403 FORBIDDEN para sales/viewer), guardado na estimativa e respeitado na confirmação. Bloqueio do Google, 1 por vez e teto diário continuam valendo; a auditoria `prospecting.search_confirmed` marca `interval_skipped`. Contrato: `ProspectingSearch.request.skip_interval`.
- Telefone digitado é dado próprio e marca entre abas (2026-11-21, FR-LEAD-003/FR-ADMIN-004; migration aditiva `20261121120000_company_phone_owned`): `PATCH /v1/leads/{leadId}/phone` grava `prospecting.companies.phone_owned_at`; com ele o número não vence com o conteúdo da Google/Maps: abrir a primeira conversa usa o número digitado (origem `CHANNEL`, que a retenção não apaga), a campanha usa o número mesmo com a Google vencida e uma nova busca ou Place Details não sobrescreve o número. **Configurações → Marca** manda `expected_updated_at` (versão em que a edição começou, guardada junto do rascunho); no 409 `STALE_WRITE` mantém o digitado e oferece "Carregar a versão salva" ou "Manter o meu e salvar por cima". Contrato manda `expected_updated_at` no `PATCH /v1/contracts/{id}` (409 mostra a mensagem do servidor).
- Base legal numa ação só e telefone do lead (2026-11-21, FR-COMP-001/FR-LEAD-003; sem migration): `POST /v1/leads/{leadId}/legal-basis` (owner/admin, `Idempotency-Key`, justificativa ≥ 30, só `LEGITIMATE_INTEREST`) registra a permissão e leva o lead até `CONTACT_ALLOWED` na mesma transação, idempotente e auditada; a conversa (ChatPanel) passa a usar essa rota em vez de percorrer a FSM com várias chamadas. `PATCH /v1/leads/{leadId}/phone` (sales+) corrige o telefone (normaliza com DDD 55, celular ou fixo BR), troca o número das conversas vindo da Google/OSM (origem `CHANNEL`, a retenção não apaga) sem apagar histórico e recusa contato com opt-out/supressão; campo "Corrigir telefone" na gaveta do lead no CRM. Script dev `pnpm --dir backend run repair:phones` (idempotente, imprime só contagens) recalcula `companies.normalized_phone` e `conversations.contact_address` gravados com o erro do DDD 55 e copia para o número certo as supressões ativas gravadas com o número errado (só INSERT).
- Agente IA e ativação do agente (2026-11-21, FR-ADMIN-002/FR-AI-001/FR-AI-005; sem migration): **Configurações → Empresa** ganha "Agente e serviços" (nome do agente, tom, tamanho das respostas, serviços do catálogo com descrição e diferenciais: etapas `services`, `offer`, `agent_identity` do rascunho) e **"Ativação do agente"**: versão ativa × rascunho lado a lado, etapas que faltam, botão **Simular e ativar** (simula os cenários críticos com o rascunho, espera o resultado desta simulação e ativa só com 100%; nada é enviado) e histórico com **Restaurar** (copia para o rascunho, com confirmação quando já há rascunho). A tela avisa que o perfil só entra no prompt com `PROMPT_TEMPLATE=universal` e mostra o modo do engine. `GET .../versions/{version}/simulation` ganha `created_at` (aditivo). **Agente IA**: laboratório real (`POST /v1/ai/simulations/message`: classifica e sugere a mensagem digitada com o contexto ativo, mostra a decisão do backend; sem conversa, sem `ai_run`, sem envio), cenários de regressão reais (`GET /v1/ai/scenarios` + "Executar cenários"; organização sem cenário recebe os críticos padrão em vez de 422), latência média real a partir de `ai_runs` e modo do prompt em `GET /v1/ai/status` (`prompt_template`, `avg_latency_ms`, `latency_runs`; AI Engine expõe `prompt_template` em `POST /v1/providers/check`). Removidos os blocos sem fonte (gráfico de avaliações, taxa de resolução, turnos médios e playbook estruturado fictício); o cartão Playbook lista os documentos PLAYBOOK reais da base. **Ambiente**: compose repassa `PROMPT_TEMPLATE` (padrão `legacy`), `LOW_CONFIDENCE_THRESHOLD`, `OLLAMA_*_TIMEOUT_S`, `OLLAMA_NUM_CTX`, `INDEX_PLAYBOOKS_ON_STARTUP`, `AI_ENGINE_TIMEOUT_MS`, `AI_CONFIDENCE_THRESHOLD_DEFAULT`, `SESSION_TTL_HOURS` e `MAPS_SCRAPER_MAX_NEIGHBORHOODS`/`JOB_TIMEOUT_S`/`POLL_MS` com os padrões do código; `frontend/.env.example` passa a `NEXT_PUBLIC_DATA_SOURCE=api` e o modo demonstração mostra uma faixa no topo de toda tela. **Textos longos** (laboratório, envio de documento/playbook, formulários da aba Empresa) guardam rascunho com `useDraft` ("Rascunho recuperado / Descartar", limpo no sucesso; restaurar versão descarta os da aba Empresa); conflito `DRAFT_REVISION_CONFLICT` na aba Empresa relê o agent-config, mantém o que foi digitado e pede para salvar de novo.
- Nenhum texto digitado se perde (2026-11-21, NFR/FR-MSG-001/FR-ADMIN-001/FR-CRM-002/FR-LEAD-006; sem migration): `useDraft` passa a valer para o **campo de resposta de cada conversa** (um rascunho por conversa, com a sugestão de origem e os sinais da IA; envio confirmado ou de resultado incerto apaga, mesmo se a pessoa trocou de conversa antes da resposta), motivo de devolver à IA e justificativa da base legal; **Configurações → Perfil, Marca e Catálogo** ("Rascunho recuperado / Descartar"; descartar na troca de aba apaga o rascunho); **CRM**: nota e próxima ação por lead/oportunidade e o CSV colado sobrevive a fechar o diálogo (some depois de importar). **Catálogo entre abas**: `PUT /v1/settings/commercial-catalog` com `revision` diferente da atual → 409 `CATALOG_REVISION_CONFLICT` (sem `revision` continua gravando por cima: seed e assistente do Agente IA); a tela manda a revisão de partida, recarrega no 409, mantém o digitado e oferece "Carregar a revisão N" ou "Manter o meu e salvar por cima". **Listas cortadas avisam**: leads, conversas e notificações que param no teto de 20 páginas mostram "Lista incompleta" (conversas também quando a lista de leads foi cortada); `GET /v1/leads/{leadId}/timeline` ganha `truncated` (aditivo) e a gaveta avisa que mostra só os 50 mais recentes. `useDraft`: chave nova usa o inicial dela como base (não grava mais o valor do servidor como rascunho).
- Rede e integridade de dados no frontend (2026-11-21, NFR/FR-AUTH-001; sem contrato novo, sem migration): **retentar a mesma ação reaproveita a `Idempotency-Key`** (por método + rota + corpo, por 10 min, até o sucesso; corpo diferente = ação nova) em `lib/api/client.ts`, sem mudar as telas; leituras com 2 retentativas curtas e mutações **nunca** reenviadas sozinhas (offline falha na hora); **aviso global de conexão** no shell (sem internet ou `GET /v1/health` fora, região `role=status`; ao voltar, revalida o que falhou; desligado no modo demonstração); **sessão expirada**: qualquer 401 revalida a sessão, guarda a rota e o login volta para ela; **rascunho local** `useDraft` (`lib/hooks/use-draft.ts`, sessionStorage por usuário + entidade, inerte sem sessão, apagado ao sair da conta) aplicado em Montar proposta e Contrato (chave com `updated_at`), com "Rascunho recuperado / Descartar"; Documentos avisa quando a lista atinge o teto de 200 por tipo; sessão sem organização (`organization: null`) não derruba mais o cabeçalho; mensagens claras para 5xx sem corpo, `IDEMPOTENCY_IN_PROGRESS` e `IDEMPOTENCY_UNAVAILABLE`.
- Alertas no WhatsApp pessoal do dono e follow-up de campanha (2026-11-21, FR-NOTIF-003/FR-CAMP-004; migration aditiva `20261121100600_alerts_followups`): **Configurações → Alertas** (`?tab=alertas`, owner/admin) com celular E.164 BR e eventos liga/desliga; o número conectado da empresa manda "🔔 Fareja: <empresa> <motivo>. Abrir: <link>" quando há handoff por intenção de compra ou pedido de pessoa, proposta aceita (evento novo `proposal.accepted`) ou lead de campanha respondeu; destino INTERNO (não é lead nem campanha) pelo caminho seguro do gateway (`kind: INTERNAL`, reconfirmado no verify); 1 alerta a cada 30 min por conversa/evento e 30 por dia; WhatsApp fora → sino (`OWNER_ALERT`); botão de teste (`GET/PUT /v1/alerts/settings`, `POST /v1/alerts/test`). **Follow-up**: item de campanha enviado sem resposta após N dias úteis (padrão 2, 0 desliga, `GET/PUT /v1/campaigns/{id}/followup-settings`) ganha 1 rascunho (modelo com variação, sempre para revisão; IA local pendente de rota no AI Engine), cancelado se o lead responder, sair, for para humano ou mudar de etapa; aprovação humana em lote (`GET /v1/followups`, `POST /v1/followups/approval`, `PATCH /v1/followups/{id}`, `POST /v1/followups/{id}/discard`); envio pelo agendador da campanha (janelas, intervalo e teto diário contando os follow-ups). Seção "Follow-ups do dia" em Campanhas.
- Conversas — cenários de entrada do WhatsApp real (2026-11-21, FR-MSG-002/FR-COMP-002/FR-AI-002; matriz em `docs/reports/fase-1.4/conversas-cenarios.md`): **reação** vira aviso na conversa ("Reagiu com 👍") sem mudar funil, sem opt-out, sem IA; **mídia** guarda tipo e legenda ("[Áudio recebido]", "[Imagem] legenda"), nunca baixa nem transcreve, e mídia sem texto com a IA ativa vai para humano (handoff `LOW_CONFIDENCE`); **editada** é avaliada de novo (opt-out vale para o texto novo), **apagada** vira aviso (opt-out já aplicado continua), **encaminhada** é marcada; mensagem temporária/visualização única é desembrulhada; **rajada** de mensagens é classificada uma vez com o texto de todas; "quem é você?" entra na guarda de honestidade; "como conseguiu meu número?" vai para humano com resposta honesta sugerida no resumo do handoff; resposta de **número em outro formato** casa com/sem nono dígito e número sem lead vira notificação `UNKNOWN_CONTACT` (sem criar lead; `SAIR` de número desconhecido suprime o número). AI Engine: rede léxica liga pedido de ligação/proposta/fechar (com erros de digitação) e comando sozinho ("SAIR"); guardrail marca link e endereço inventados. Contrato do gateway aditivo (`message_type` `reaction`/`edit`/`revoke`, `target_external_message_id`, `forwarded`; schema 1.0). Migration aditiva `20261121100200_inbound_events` (`notification_type = UNKNOWN_CONTACT`).
- CRM, Dashboard e notificações (2026-11-21, FR-CRM-002/FR-ANALYTICS-001/FR-NOTIF-001): gaveta do lead com **último contato, responsável (dono do lead pela lista de membros), próxima ação com data (Concluir) e histórico** (atividades, notas, mudanças de etapa e propostas) por `GET /v1/leads/{leadId}/timeline`; formulário de nota (qualquer lead, `PATCH /v1/leads/{id}`) e de atividade/próxima ação (lead com oportunidade); `PATCH /v1/opportunities/{id}/activities/{activityId}` conclui; `GET /v1/opportunities` ganha `last_contact_at` e `next_action` (aditivo). **Seleção em lote** na tabela do CRM: "Criar campanha com N selecionados" (mesmo fluxo da Prospecção) e "Mover N para…". Dashboard: **Atividades recentes** reais por `GET /v1/analytics/activities` (audit_log traduzido, sem PII). Sino com **número de não lidas**, clique marca como lida e "Marcar todas como lidas" (`PATCH /v1/notifications/{id}/read`, `POST /v1/notifications/read-all`). Sem migration.
- Conversas (2026-11-21, FR-MSG-001/FR-AI-002): a lista traz **prévia da última mensagem, não lidas por pessoa e handoff aberto** (motivo e resumo no painel do Agente IA); `POST /v1/conversations/{id}/read` (viewer+) grava a leitura; `GET /v1/conversations/{id}/insight` devolve a última análise gravada em `ai.ai_runs` (sobrevive ao recarregar; `outdated` e sem rascunho quando chegou mensagem nova). Polling leve no modo api (lista 15 s, mensagens 10 s, análise 15 s; pausa com a aba em segundo plano). Migration aditiva `20261121100300_conversation_reads` (`messaging.conversation_members.last_read_at`).
- Conversas/Campanhas (2026-11-20): **"Criar campanha com N selecionados"** na Prospecção (importa as que ainda não são leads, com dedup, e abre Campanhas → Nova campanha com a lista); campanha com **lista explícita de leads** (`filters.lead_ids`, aditivo no OpenAPI, sem migration) com as mesmas exclusões e `excluded_leads` um a um; atalho "Usar a última seleção da Prospecção"; import devolve `leads[]` (aditivo). **"A proposta move o card"**: proposta recusada → oportunidade LOST (`PROPOSAL_REJECTED`) e lead Perdido; aceita → NEGOTIATION; na conversa, recusa classificada pela IA só sugere "mover para Perdido" com confirmação humana. Conversa no WhatsApp: "Registrar base legal" (interesse legítimo B2B com justificativa, auditado) quando falta permissão.

- Prospecção (SCR-010): campo **Cidade** com autocompletar — combobox no padrão do Nicho, sugere até 8 dos 5.571 municípios do IBGE a partir de 2 letras (sem acento/caixa; começa-com antes de contém; capitais e cidades grandes no desempate), escolher preenche `Cidade - UF` (formato já usado pela busca) e texto livre continua aceito. Lista estática gerada uma vez da API de Localidades do IBGE por `frontend/scripts/gen-cities-br.mjs` (`frontend/src/features/prospeccao/lib/cities-br.ts`, ~74 KB, carregada por import dinâmico no foco). Sem mudança de contrato nem de backend.
- FR-PROS-008 — fonte opcional **Google Maps via coleta automatizada, não oficial** (`PLACES_PROVIDER=maps_scraper`; decisão do Victor em 2026-11-19, risco dos termos do Google assumido, ADR em `DECISIONS.md`). Novo serviço local `backend/gateways/maps-scraper` com o motor do google-maps-scraper-kit (MIT, commit `15dd80b`, `NOTICE` com origem e alterações: token interno obrigatório, interface web desligada, `SCRAPER_ALLOWED_HOSTS`, sem retentativa após bloqueio), testes `pytest` via `uv`, imagem `docker/maps-scraper/Dockerfile` (Chromium + libs) e perfil `scraper` no compose (rede `internal` + `scraper_egress`, porta só em `127.0.0.1:8791`). Backend: `MapsScraperClient` (job → polling → linhas parciais → job apagado), `GET /v1/prospecting/source`, opções `mode`/`enrich_contacts`/`read_reviews`, `progress` com registro "Ao vivo", `score-site-v1` com temperatura (`temperature`) e `extras` (categoria, link, horário, e-mails, redes) no candidato, contenção `MAPS_SCRAPER_*` (buscas/dia, resultados, intervalo, 1 por vez, pausa após captcha) e migration aditiva `20261119100000_maps_scraper`. Frontend: opções da coleta, aviso de termos, progresso por etapas, pinos por temperatura, lead em destaque e histórico de caçadas (fluxos em `docs/reports/fase-1.4/garimpo/fluxos.md`).
- FR-CRM-004/005/006, FR-ADMIN-004/005 — **documentos comerciais**: Configurações → Marca e documentos (logo PNG/JPG até 1 MB no banco e dados de emissão; `GET/PUT /v1/settings/brand`, `POST /v1/settings/brand/logo`); **proposta em PDF** montada do catálogo no CRM ("Montar proposta" na gaveta do lead: pacotes com "o que inclui" de `pacotes.md`, preço do catálogo ou item livre digitado, desconto só com política, entrada+saldo/parcelado/à vista, validade, observações; numeração `PROP-AAAA-NNNN`; "Baixar PDF", "Copiar mensagem para WhatsApp", "Marcar como enviada"; oportunidade INTERESTED → PROPOSAL); **contrato** de criação de site (modelo pt-BR, "MODELO — revisar com advogado antes de usar") gerado da proposta aceita, editável, emitido com PDF guardado + SHA-256 + versão (`CONT-AAAA-NNNN`), assinado (PDF opcional) e cancelado sem nunca apagar; página **Documentos** (`/documentos`, item na barra lateral) com filtros. PDF no backend com `pdfmake` 0.3.13 (Roboto embutida, sem navegador). Migration aditiva `20261119100200_documents` (`core.organization_brands`, `crm.document_sequences`, `crm.contracts`, `crm.contract_versions` com triggers de imutabilidade, colunas nulas `number`/`details`/`sent_at` em `crm.proposals`). Script `pnpm run seed:comercial` (dev) carrega `docs/comercial/` no catálogo e na base de conhecimento, idempotente.
- FR-CAMP-001/002/003 — **campanha diária** (`/campanhas`, item na barra lateral): seleção "top N por nicho" pelo score com exclusões (opt-out/supressão, DO_NOT_CONTACT, cliente, conversa em humano, recontato, outra campanha, celular sem E.164 BR), rascunho por lead pela IA local (`ai: POST /v1/outreach-draft`, primeira pessoa, assinado pelo nome do Perfil; IA fora → modelo com variação marcado para revisão), validação (sem link, com opção de sair, validador comercial), aprovação humana obrigatória com base legal explícita (permissão `LEGITIMATE_INTEREST` com justificativa auditada por lead e lead → `CONTACT_ALLOWED` pela FSM), envio pelo worker um por vez (janelas no fuso da organização, teto diário dividido entre janelas, intervalo mínimo, envio `AUTOMATIC` pela autorização assinada com reconfirmação, nunca reenvia), pausa automática (falhas/opt-outs no dia ou WhatsApp desconectado), pausar/retomar e modo manual (copiar/abrir no WhatsApp/marcar enviado). Rotas de campanha do contrato implementadas + aditivas (`preview`, detalhe, `PATCH` do item, `pause`, `resume`, `manual-sent`). Migration aditiva `20261119100100_campaigns` (colunas de configuração em `crm.campaigns`, de rascunho/aprovação/envio em `crm.campaign_leads`, `ai_run_kind = CAMPAIGN_DRAFT`).
- Conversas: guarda de honestidade — pergunta "é robô/automático?" nunca recebe resposta automática (motor de decisão: `WAIT` com rascunho para revisão humana).
- WhatsApp real pronto para parear: override `docker/compose.whatsapp-real.yml` (gateway `baileys` + `WA_REAL_SESSION_ENABLED`, rede `wa_egress`, backend **e worker** com `MESSAGING_PROVIDER=whatsapp_gateway` e `GATEWAY_*`), atalho `pnpm run docker:up:whatsapp-real` e runbook `docs/runbooks/whatsapp-real.md`. Padrão continua simulado.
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

- Conversas em tela cheia no estilo de mensageiro: colunas sem margem (lista, chat e Agente IA) com rolagem própria e campo de mensagem fixo, paleta local `.conversas-theme` nos dois temas (DESIGN §3, contraste AA testado), busca e chips em pílula, linhas com avatar, prévia, hora e contador de não lidas, balões com rabicho, hora e estado de entrega. A barra lateral recolhe ao entrar em Conversas e volta ao estado anterior ao sair, sem gravar preferência. Funcionalidades, filtros na URL, selos de estado, bloqueios e revisão de envio não mudaram.
- Polimento visual (skill unslop, CC BY 4.0, Damir Sokolovsky) nas telas Dashboard, CRM, Conversas, Campanhas, Documentos, Agente IA, Configurações, Studio e Login, com a mesma direção da Prospecção. `KpiCard` e `SectionCard` deixaram de desenhar o ícone em ladrilho tingido; as props `icon` e `tone` continuam aceitas e não são mais exibidas. O escopo do KPI virou texto atenuado e os números passaram a peso 500. Os cartões de status do Agente IA saíram dos fundos tingidos para a superfície neutra. Os chips de filtro passaram a `rounded-md`, os selos de canal, nicho e versão viraram texto atenuado, o itálico saiu, o ícone de faísca da IA foi trocado por robô ou removido, os espaçamentos de 6 e 10 px em formulários, listas e chips passaram a 8 e 12 px e as legendas curtas perderam o ponto final. Funcionalidades, fluxos, conteúdo e avisos legais não mudaram.
- `pnpm run dev:worker` passa a ler o `.env` da raiz (antes o worker no host subia sem as variáveis).
- Os 14 documentos de especificação foram reescritos com conteúdo do Fareja.AI, preservando número, nível e ordem dos títulos (relatório em `docs/reports/fase-1.1-estrutura.md`).
- ADR-01 a ADR-06 e ADR-10 passam a "Aceita (planejamento)"; ADR-13 a ADR-80 marcadas PENDENTE como posições legadas.
- `CLAUDE.md`: regra de delegação de modelos (somente Opus e Sonnet; Fable e Haiku proibidos salvo pedido explícito).


### Removido

- Referências ao produto de origem do template, à pasta de originais que não existe no repositório e a caminhos de monorepo inexistentes.
- Variável `PROSPECTING_BASE_URL`: a prospecção passou a ser módulo do backend (ADR-04).


### Corrigido

- Revisão de design das telas (2026-11-24, NFR-001; sem contrato, sem migration; relatório `docs/reports/revisao-design-2026-11-24.md`): **erro de hidratação** no Agente IA e em Configurações → Perfil (seção hidratava depois de a sessão chegar; `useSession` repete o estado do servidor até hidratar); **KpiCard** com escopo sempre abaixo do rótulo e número no pé do cartão (fileiras do Dashboard e do CRM alinhadas); funil do Dashboard sem a frase "Nenhuma entrada nesta etapa no período" repetida (fica para leitor de tela); CRM no celular com Status e Tag na mesma linha e seletor de período mais compacto; nome no cartão do kanban limitado a 2 linhas (texto inteiro na dica); cabeçalho do `SectionCard` quebra linha no celular (ação desce em vez de espremer o título); busca de Conversas "Buscar ou iniciar conversa" (o texto antigo era cortado); "Não informado" do Agente IA sem fonte monoespaçada; texto "cria os cenários críticos padrão" em Simulações. Novo `PRODUCT.md` na raiz; `docs/DESIGN.md` atualizado ao código (mapa OSM/Google, i18n, caminhos).
- Revisão de código (2026-11-21): **telefone com DDD 55 (RS)** sem DDI virava número errado (`(55) 99123-4567` → `+55991234567`); `normalizePhone` sempre prefixa 55 com 10/11 dígitos (vale para prospecção, dedup, supressão e import CSV). Mensalidade por palavra inteira ("sem mensalidade", "semestre" e "mesmo" não são mais recorrentes). Campanhas: conversa em `AUTOMATION_PAUSED` sai da seleção (motivo `HUMAN_CONVERSATION`) e bloqueio da política no envio vira pulo `SKIPPED_*` que não conta para a pausa automática; fuso da organização validado (IANA) e uma organização com erro não para o `tick` das outras; trava de envio com token (libera só a própria); edição/descarte e aprovação gravam só se o item não mudou (`409 CAMPAIGN_LEAD_CHANGED`) e o worker relê o texto depois do claim; `REJECT` com `text` → 422; nicho por palavra inteira ("Bar" não pega "Barbearia"); janelas ordenadas e sem sobreposição (backend e frontend); geração de rascunhos com um job por campanha; envio manual com o teto conferido sob lock da campanha; restaurar falha contada não zera o contador do dia (auditoria); item de campanha com resultado desconhecido é ligado à mensagem e fechado pela reconciliação/revisão humana (`SENT` conta no teto, `SEND_NOT_SENT` nunca volta). Reconciliação não recua mais `last_outbound_at`. Documentos: proposta vencida não é aceita (`409 PROPOSAL_EXPIRED`) e a validade recomeça ao marcar enviada; PDF do contrato desenhado fora da transação (`409 CONTRACT_CHANGED` se o rascunho mudou); `POST /v1/proposals` e `POST /v1/opportunities` exigem `Idempotency-Key`; PUT da marca e PATCH do contrato aceitam `expected_updated_at` (opcional, `409 STALE_WRITE`); `GET /v1/documents` devolve `truncated`. Coleta maps_scraper nunca fica presa em RUNNING. **Sem estado correspondente na FSM:** proposta aceita leva a oportunidade a NEGOTIATION, mas `LeadStatus` não tem estado de negociação (`NEGOTIATION` ↔ lead `PROPOSAL`), então o card do lead continua em Proposta (documentado; mudar exige ADR/contrato).
- Conversas (2026-11-20): com o WhatsApp conectado a tela dizia "aberta no canal simulado" — o adaptador do frontend fixava `channel: 'SIMULATED'` e o texto era fixo. Agora o canal vem do backend, a tela diz o que falta para o WhatsApp (celular válido, base legal) e conversa SIMULATED antiga é encerrada e reaberta no WhatsApp. "Devolver à IA" pede o motivo (o backend já exigia). Painel "Agente IA" e outras telas sem nomes técnicos (ConversationInsight, "Decisão do backend", códigos FR-…).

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
