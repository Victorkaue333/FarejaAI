# Spec-Driven Development — Fareja.AI

> **Contrato de especificação do Fareja.AI — versão 0.2 (proposta da Fase 1.1, 2026-11-18).** Este documento descreve **como** o produto deve se comportar: atores, requisitos citados por ID, entidades, contratos, telas, regras críticas, verificação e organização do trabalho. Nada aqui está implementado: as pastas `ai_engine/`, `backend/`, `database/` e `docker/` estão vazias e `frontend/public/` contém apenas os logotipos.

> **Rastreabilidade-alvo:** requisito ⇄ tela ⇄ entidade ⇄ endpoint ⇄ teste ⇄ critério de aceite. Os identificadores (FR, NFR, SCR, T) são definidos somente em [rastreabilidade.md](rastreabilidade.md); este SDD os cita e acrescenta o comportamento esperado.


> Versão anterior arquivada em [archive/pre-fase-1.1/docs/spec/spec-driven-development.md](../archive/pre-fase-1.1/docs/spec/spec-driven-development.md).

---

## Índice

O documento tem 22 capítulos. Cada capítulo aponta para a fonte única do assunto em vez de repetir conteúdo: requisitos em [rastreabilidade.md](rastreabilidade.md), tipos e máquinas de estado em [contratos](../contracts/README.md), versões e comandos em [plano-fundacao.md](plano-fundacao.md), campos de tabela em [DATABASE.md](../DATABASE.md) e decisões em [DECISIONS.md](../DECISIONS.md).

- Capítulos 1 a 4: visão do produto, atores e permissões, requisitos funcionais e não funcionais.
- Capítulos 5 a 8: arquitetura, modelo de dados, catálogo de endpoints e navegação.
- Capítulos 9 a 12: telas, regras de negócio críticas, histórias de usuário e plano de verificação.
- Capítulos 13 a 18: divisão de trabalho, riscos, resumo de ADRs, CI/CD, variáveis de ambiente e observabilidade.
- Capítulos 19 a 22: diagramas de sequência, roadmap, onboarding de desenvolvedores e estrutura do projeto.


## 1. Visão e Contexto do Produto

O Fareja.AI nasce para resolver um problema concreto de prestadores de serviços digitais: encontrar empresas locais com sinais de baixa presença digital, decidir quais valem uma abordagem e conduzir a conversa comercial sem perder controle sobre o que é enviado. O produto combina prospecção pela Google Places API (New), CRM, campanhas revisadas, inbox com IA local que sugere respostas e transferência obrigatória para um humano quando o contato pede atendimento ou demonstra intenção de compra.


### 1.1. O que é

O Fareja.AI é uma plataforma B2B multiorganização. Cada organização (um desenvolvedor autônomo ou uma agência) pesquisa negócios por segmento, cidade e raio, transforma candidatos em leads com score explicável, registra autorização de contato, organiza oportunidades em funil e acompanha conversas. A IA roda localmente (Ollama para geração e classificação, txtai como biblioteca de busca semântica dentro do AI Engine) e apenas sugere: o backend decide toda transição de funil e todo envio. O Website Studio, que instanciaria templates próprios ou licenciados para clientes, é Pós-MVP.

**O que o Fareja.AI não é:** ferramenta de disparo em massa, robô que fecha vendas sozinho, nem clonador de sites de terceiros.


### 1.2. Ecossistema modular de produtos

| Módulo | Escopo | Requisitos | Fase |
|---|---|---|---|
| Autenticação e organização | sessão, organização, convites, papéis, auditoria | FR-AUTH-*, FR-USER-001, FR-ACCESS-* | MVP |
| Prospecção | estimativa de custo, busca em job, mapa, presença digital, proveniência | FR-PROS-001 a FR-PROS-007 | MVP |
| Leads | importação deduplicada, score, tabela, ciclo de vida | FR-LEAD-001 a FR-LEAD-005 | MVP |
| Compliance | permissão de contato, opt-out permanente, retenção | FR-COMP-001 a FR-COMP-003 | MVP |
| Campanhas | elegibilidade, rascunhos por IA, aprovação, agendamento | FR-CAMP-001 a FR-CAMP-003 | MVP |
| CRM | funil kanban, atividades, notas, propostas | FR-CRM-001 a FR-CRM-003 | MVP |
| Conversas | inbox, ingestão idempotente, handoff, envio sob política | FR-MSG-001 a FR-MSG-004 | MVP (envio real depende de ADR-07) |
| Agente de IA | provedor Ollama, classificação, sugestão, conhecimento, simulador | FR-AI-001 a FR-AI-005 | MVP |
| Notificações | alertas in-app; e-mail e push depois | FR-NOTIF-001, FR-NOTIF-002 | MVP / Pós-MVP |
| Analytics | indicadores derivados de eventos reais | FR-ANALYTICS-001 | MVP |
| Website Studio e Projetos | templates, editor, exportação, entrega | FR-STUDIO-002 (associação, MVP), FR-STUDIO-001 (editor e exportação) | MVP parcial / Pós-MVP |


### 1.3. Objetivo do ciclo (produto)

O primeiro ciclo de produto deve provar, com dados fictícios e integrações simuladas, o fluxo **busca → lead qualificado → contato autorizado → conversa assistida → oportunidade → handoff humano**. O ciclo é considerado concluído quando os cenários críticos da §12.2 passam de forma automatizada: nenhuma chamada real ao Google em testes, nenhum envio após opt-out ou handoff, nenhum preço inventado pela IA e isolamento completo entre organizações.


### 1.4. Personas

| Persona | Meta principal | Papel típico | Contexto de uso |
|---|---|---|---|
| Desenvolvedor autônomo | Conseguir os primeiros contratos de site com pouca operação | `owner` | Desktop na prospecção e no CRM; celular para alertas de handoff |
| Agência | Operar um pipeline com vários vendedores e segmentos | `owner` ou `admin` | Configura catálogo, IA, limites de custo e equipe |
| Vendedor | Assumir conversas quentes e fechar propostas | `sales` | Inbox, detalhe do lead, funil e propostas |
| Sócio ou gestor | Acompanhar resultados sem alterar dados | `viewer` | Dashboard e analytics |

O detalhamento de objetivos e dores de cada persona fica no [PRD](../PRD.md); aqui interessa o vínculo persona → papel, usado na matriz da §2.2.


### 1.5. Princípios (guiam toda decisão)

1. **Backend é a autoridade.** Transições de `LeadStatus` e `ConversationState`, a decisão `AgentAction` e todo envio de mensagem acontecem no backend (ADR-06). O AI Engine não acessa o banco e não tem endpoint de envio.
2. **IA sugere, humano responde pelo resultado.** A recomendação da IA pode ser rebaixada (`RESPOND` → `WAIT`, `HANDOFF` ou `STOP`), nunca promovida.
3. **Contato só com autorização.** Nenhum lead chega a `CONTACT_ALLOWED` sem permissão registrada; opt-out é permanente e verificado antes de cada envio.
4. **Nada inventado.** Preço, prazo e portfólio vêm somente do catálogo preenchido por humanos; a IA marca qualquer afirmação sem citação.
5. **Custo visível antes do gasto.** Toda busca paga passa por estimativa e confirmação, com tetos por busca e por dia.
6. **Ausência de site é sinal, não filtro.** Empresas com site continuam visíveis; o score explica por que uma oportunidade parece melhor que outra.
7. **Segredos só no servidor.** Chaves do Google, token interno e credenciais nunca chegam ao navegador, ao log ou ao Git, exceto a chave de navegador do Maps restrita por referrer.


### 1.6. Metas do MVP (primeiro ciclo)

| Indicador | Definição operacional | Meta inicial | Requisito de apoio |
|---|---|---|---|
| Leads qualificados | Leads deduplicados com `score_breakdown` e `rules_version` registrados | Linha de base a medir no piloto | FR-LEAD-001, FR-LEAD-002 |
| Contatos autorizados | Envios cujo lead tem `contact_permission` válida no momento do envio | 100% | FR-COMP-001, FR-MSG-004 |
| Handoffs corretos | Pedidos de humano ou de compra que resultam em `HUMAN_PENDING` com a IA bloqueada | 100% nos cenários críticos | FR-MSG-003, FR-AI-005 |
| Erros graves | Preço inventado, envio após opt-out, resposta automática após handoff | 0 nos cenários de aceite | FR-COMP-002, FR-AI-003 |
| Custo de prospecção | Chamadas à Places API por lead importado | Linha de base a medir | FR-PROS-002 |
| Conversão | Leads em `WON` sobre leads que chegaram a `PROPOSAL` (proposta, até definir o estágio da oportunidade) | Meta definida após linha de base | FR-CRM-003, FR-ANALYTICS-001 |


## 2. Atores e Permissões (RBAC × Organizações)

Toda requisição autenticada carrega um usuário, uma organização ativa e um papel nessa organização (`core.memberships`). O backend aplica as duas verificações em todas as rotas: o papel autoriza a ação (FR-ACCESS-001) e o escopo da organização filtra os dados (FR-ACCESS-002). O frontend apenas esconde o que o papel não permite; nunca é a barreira de segurança.


### 2.1. Atores

| Ator | Tipo | Como age no sistema |
|---|---|---|
| `owner` | Humano | Criador da organização; controla equipe, configurações, limites de custo e transferência de propriedade |
| `admin` | Humano | Gestão operacional: convida membros, aprova campanhas, mantém catálogo, playbooks e base de conhecimento |
| `sales` | Humano | Prospecta, qualifica, conversa, assume handoffs, registra atividades e propostas |
| `viewer` | Humano | Consulta dashboards, leads e conversas sem alterar nada |
| Contato do lead | Externo | Recebe e envia mensagens pelo canal; pode pedir humano ou opt-out a qualquer momento |
| Sistema (backend e worker) | Serviço | Executa jobs, aplica o motor de decisão, dispara transições automáticas previstas nos contratos |
| AI Engine | Serviço interno | Classifica e sugere; não decide nem envia; autenticado por `AI_INTERNAL_TOKEN` |
| Google Places API (New) | Serviço externo | Fonte de candidatos; chamada somente pelo backend, com field mask e teto de custo |


### 2.2. Matriz de permissões por papel e organização

Legenda: ✓ permitido; — negado com `403`; "proposta" indica célula que o backbone ainda não fixa e precisa de confirmação. Acesso a recurso de outra organização sempre retorna `404`, independentemente do papel. Esta matriz é a fonte dos testes negativos de T-ACCESS-001.

| Ação | owner | admin | sales | viewer | Base |
|---|---|---|---|---|---|
| Ler leads, funil, conversas, notificações e analytics | ✓ | ✓ | ✓ | ✓ | FR-ACCESS-001, proposta para conversas do `viewer` |
| Convidar membro e definir papel | ✓ | ✓ | — | — | FR-AUTH-003 |
| Conceder papel `owner` ou transferir propriedade | ✓ | — | — | — | proposta |
| Alterar configurações, catálogo de serviços e tabela de preços da Places | ✓ | ✓ | — | — | FR-ADMIN-001 |
| Estimar busca de prospecção | ✓ | ✓ | ✓ | — | FR-PROS-002, proposta para `sales` |
| Executar busca confirmada (gera custo) | ✓ | ✓ | ✓ | — | FR-PROS-001, proposta para `sales` |
| Pedir Place Details de candidatos selecionados | ✓ | ✓ | ✓ | — | FR-PROS-005 |
| Importar candidatos como leads | ✓ | ✓ | ✓ | — | FR-LEAD-001 |
| Editar o próprio perfil comercial | ✓ | ✓ | ✓ | ✓ | FR-USER-001, proposta |
| Editar tags e notas de lead | ✓ | ✓ | ✓ | — | FR-LEAD-003 |
| Transicionar `LeadStatus` conforme tabela | ✓ | ✓ | ✓ | — | contratos (`sales`+) |
| Reabrir lead `LOST` → `RESEARCHED` | ✓ | ✓ | — | — | contratos (`admin`+) |
| Registrar permissão de contato | ✓ | ✓ | ✓ | — | FR-COMP-001, proposta para `sales` |
| Registrar opt-out (supressão) | ✓ | ✓ | ✓ | — | FR-COMP-002, proposta para `sales` |
| Criar campanha e gerar rascunhos | ✓ | ✓ | ✓ | — | FR-CAMP-001, FR-CAMP-002 |
| Aprovar e agendar campanha | ✓ | ✓ | — | — | FR-CAMP-002, FR-CAMP-003, proposta |
| Mover oportunidade, registrar atividade e proposta | ✓ | ✓ | ✓ | — | FR-CRM-001 a FR-CRM-003 |
| Aceitar handoff e enviar mensagem humana | ✓ | ✓ | ✓ | — | FR-MSG-003, FR-MSG-004 |
| Pausar, retomar ou devolver conversa à IA | ✓ | ✓ | ✓ | — | contratos (auditado) |
| Habilitar resposta automática da organização | ✓ | ✓ | — | — | motor de decisão regra 7, proposta |
| Testar provedor de IA | ✓ | ✓ | — | — | FR-AI-001, proposta |
| Publicar documento ou playbook na base de conhecimento | ✓ | ✓ | — | — | FR-AI-004, proposta |
| Executar simulações e ver avaliações | ✓ | ✓ | ✓ | — | FR-AI-005, proposta para `sales` |
| Consultar trilha de auditoria | ✓ | ✓ | — | — | FR-ACCESS-003, proposta |

Chaves do Google e o token interno não são editáveis por nenhum papel na interface: vivem em variáveis de ambiente (FR-INT-002). A tela de integrações mostra apenas o estado de configuração.


### 2.3. Papéis que disparam transições (detalhe em §10.2)

As transições de funil seguem a coluna "Quem dispara" da tabela `LeadStatus` em [contratos](../contracts/README.md). Em resumo: `sales` ou superior move o lead manualmente entre `NEW`, `RESEARCHED`, `QUALIFIED`, `CONTACT_ALLOWED`, `INTERESTED`, `PROPOSAL`, `WON` e `LOST`; somente `admin` ou superior reabre um lead perdido; o sistema dispara `CONTACTED` ao confirmar o primeiro envio, `REPLIED` ao ingerir uma resposta e `OPTED_OUT` quando a classificação de opt-out é confirmada. O papel `viewer` nunca dispara transições. Mudança de papel de um membro é ação sensível, gera evento em `core.audit_log` e vale a partir da próxima requisição.


### 2.4. Fora do RBAC deste ciclo

- Papéis customizados e permissões por campo ou por registro (por exemplo, vendedor que só enxerga os próprios leads).
- SSO corporativo (SAML/OIDC) e provisionamento SCIM; o provedor de identidade do MVP ainda está pendente (ver [plano-fundacao.md](plano-fundacao.md), §7).
- Usuário com papéis diferentes em várias organizações na mesma sessão; o MVP trabalha com uma organização ativa por vez.
- Portal para o cliente final do prestador e acesso de terceiros a propostas.
- Política de aprovação em várias etapas para campanhas.


## 3. Requisitos Funcionais (FR-*)

Os requisitos são definidos, com prioridade, telas, entidades, endpoints, testes e critério de aceite, na [matriz de rastreabilidade](rastreabilidade.md#requisitos-funcionais). Cada subseção abaixo cita os IDs do domínio e acrescenta o comportamento esperado e os cenários negativos que os testes devem cobrir. Prioridades: **Deve** (MVP), **Pode** (MVP se houver capacidade) e **Pós-MVP**.


### 3.1. Autenticação e organizações (`auth`)

- FR-AUTH-001 — Login, sessão e logout (Deve).
- FR-AUTH-002 — Criação da organização no primeiro acesso, com o criador como `owner` (Deve).
- FR-AUTH-003 — Convite de membro com papel (Deve).

**Comportamento:** usuário autenticado sem organização é redirecionado ao onboarding e não acessa nenhuma rota de negócio. A sessão expõe usuário, organização ativa e papel por `GET /v1/auth/session`. O provedor de identidade (sessão própria no NestJS ou provedor externo) ainda não foi escolhido e bloqueia o detalhamento de login e logout.

**Cenários negativos:** sessão expirada ou ausente retorna `401`; convite feito por `sales` ou `viewer` retorna `403`; segundo `owner` não é criado no onboarding.


### 3.2. Usuários e perfis comerciais (`users`)

- FR-USER-001 — Perfil comercial do usuário: nome de exibição e assinatura usada nos rascunhos (Deve).

**Comportamento:** a assinatura do vendedor responsável é inserida nos rascunhos de campanha e nas sugestões de resposta, sempre identificada como texto do usuário e nunca gerada pela IA. A leitura do perfil vem da sessão; a rota de edição do perfil ainda não existe no contrato.

**Cenários negativos:** assinatura com mais caracteres que o limite do canal é rejeitada com `422`; um usuário não edita o perfil de outro.


### 3.3. Permissões e auditoria (`access`)

- FR-ACCESS-001 — RBAC `owner`/`admin`/`sales`/`viewer` aplicado no backend (Deve).
- FR-ACCESS-002 — Isolamento por organização em toda leitura e escrita (Deve).
- FR-ACCESS-003 — Auditoria de ações sensíveis (Deve).

**Comportamento:** um guard global do NestJS resolve papel e organização antes do controller; todo repositório filtra por `organization_id`. São ações sensíveis, com registro de ator, alvo, antes/depois e `requestId`: transições de funil, criação e aceite de handoff, criação de supressão, mudança de papel, alteração de tabela de preços e de limites de custo, habilitação de resposta automática.

**Cenários negativos:** ID válido de outra organização retorna `404` (não `403`, para não revelar existência); ação sem papel suficiente retorna `403` com `code` estável em `ProblemDetails`.


### 3.4. Prospecção (`prospecting`)

- FR-PROS-001 — Busca por segmento, cidade e raio via Places API (New), executada em job (Deve).
- FR-PROS-002 — Estimativa de chamadas e custo antes da execução, com tetos por busca e por organização/dia (Deve).
- FR-PROS-003 — Proveniência: fonte, `place_id`, field mask, data de coleta e expiração (Deve).
- FR-PROS-004 — Resultados em mapa Google com marcadores, seleção, filtros e painel lateral (Deve).
- FR-PROS-005 — Presença digital sob demanda: Place Details dos selecionados e verificação HTTP própria do site (Deve).
- FR-PROS-006 — Buscas salvas e histórico de execuções (Pode).
- FR-PROS-007 — Fonte gratuita OpenStreetMap (`PLACES_PROVIDER=osm`: Nominatim + Overpass), mesma interface do cliente Places; custo 0 com teto diário de chamadas; conteúdo ODbL fora da retenção da Google; dados OSM aparecem em mapa Leaflet com "© OpenStreetMap contributors" (Deve). A regra "dados da Places só em mapa Google" vale só para conteúdo da Google.

**Comportamento:** a prospecção é um módulo do backend (ADR-04), escrito tomando como referência o código do repositório leads-google-automation (grade de pontos e paginação de `places.py`). A busca acontece em duas etapas: `POST /v1/prospecting/estimates` calcula `calls_planned`, SKU e field mask sem chamar o Google; `POST /v1/prospecting/searches` executa a estimativa confirmada em um job BullMQ. A busca inicial pede apenas os campos necessários para mapa e lista; telefone, site, avaliação e contagem de avaliações só são pedidos no Place Details dos candidatos que o usuário selecionar. A verificação do site é uma requisição HTTP própria, com bloqueio de IPs privados e de redirecionamentos para a rede interna.

**Cenários negativos:** execução sem estimativa válida ou com estimativa expirada retorna `409`; teto diário atingido encerra o job com status `BUDGET_EXCEEDED`; testes nunca chamam a Places API real (T-PROS-001 usa mock).


### 3.5. Leads e qualificação (`leads`)

- FR-LEAD-001 — Importação de candidatos como leads, deduplicando por `place_id` na organização (Deve).
- FR-LEAD-002 — Score explicável com regras versionadas; ausência de site é sinal, não filtro (Deve).
- FR-LEAD-003 — Tabela de leads com tags, notas, filtros e ordenação (Deve).
- FR-LEAD-004 — Ciclo de vida `LeadStatus` com transições validadas e histórico (Deve).
- FR-LEAD-005 — Deduplicação global (Deve, incluído na Fase 1.2 a pedido do proprietário): empresa já salva como lead, abordada, em negociação, com proposta recusada, cliente ou com pedido de não contato não volta como lead novo em nenhuma busca posterior, em qualquer nicho, cidade ou campanha. Identidade em níveis de confiança: `place_id` (alta), CNPJ obtido legitimamente (alta), domínio + telefone (média), nome + endereço normalizados (baixa, nunca unifica sozinha e vai para revisão). A lista padrão mostra só empresas novas, com a contagem e o motivo das filtradas; empresas antigas ficam numa visão separada, e vê-las não autoriza novo contato. Recusa de proposta (`LOST` com motivo) é distinta de não contato (`core.contact_suppressions`, permanente até revogação explícita e auditada).

**Comportamento:** a importação devolve `created` e `duplicates`; um `place_id` já importado é ligado ao lead existente em vez de gerar outro. O score segue as regras da §10.1 e é recalculado quando chegam dados de Place Details, gerando nova linha de pontuação com a `rules_version` aplicada. Tags e notas mudam por `PATCH /v1/leads/{leadId}`; o status só muda por `POST /v1/leads/{leadId}/transitions`.

**Cenários negativos:** PATCH com campo `status` é ignorado ou rejeitado; transição fora da tabela retorna `409 LEAD_TRANSITION_INVALID`; importação de mais de 200 `place_ids` por chamada é rejeitada pelo schema.


### 3.6. Campanhas (`campaigns`)

- FR-CAMP-001 — Campanha só com leads `CONTACT_ALLOWED` e sem supressão (Deve).
- FR-CAMP-002 — Rascunhos gerados por IA local com revisão humana obrigatória (Deve).
- FR-CAMP-003 — Agendamento com limite de taxa, janela de horário e histórico auditável (Deve).

**Comportamento:** a campanha passa por rascunho, revisão, aprovação e agendamento, nesta ordem. Os rascunhos são `SuggestedReply` produzidos pelo AI Engine a partir do playbook e do catálogo; cada um pode ser editado pelo vendedor antes da aprovação. O agendamento gera um job por destinatário, e cada job reaplica o motor de decisão no momento do envio, porque supressão e permissão podem mudar entre o agendamento e a execução.

**Cenários negativos:** lead inelegível é recusado com motivo explícito; campanha sem aprovação não pode ser agendada; reagendar com a mesma `Idempotency-Key` não duplica jobs; nenhum envio real ocorre enquanto o gateway de mensageria (ADR-07) estiver pendente.


### 3.7. CRM e oportunidades (`crm`)

- FR-CRM-001 — Funil kanban de oportunidades (Deve).
- FR-CRM-002 — Atividades e notas por oportunidade (Deve).
- FR-CRM-003 — Propostas com valores informados por humano (Deve).

**Comportamento:** cada movimento de cartão grava `crm.stage_history` com autor e data. Atividades (ligação, reunião, tarefa) têm autor, data e vínculo com a oportunidade. A proposta exige valor digitado por um humano; a IA pode redigir o texto descritivo, mas o campo de preço nunca é preenchido automaticamente.

**Cenários negativos:** proposta sem valor humano é rejeitada; movimento de estágio inválido retorna `409`. A relação entre os estágios da oportunidade e o `LeadStatus` ainda não está definida no contrato (ver §10.2).


### 3.8. Mensagens e inbox (`conversations`)

- FR-MSG-001 — Inbox de conversas com estado (Deve).
- FR-MSG-002 — Ingestão idempotente de mensagens recebidas (Deve).
- FR-MSG-003 — Handoff humano atômico; a IA não responde após o handoff (Deve).
- FR-MSG-004 — Envio somente pelo backend, após política de estado, autorização, supressão e aprovação (Deve).

**Comportamento:** cada mensagem recebida é deduplicada por `external_message_id`, gravada e entregue ao motor de decisão (§10.3 e §10.7). Mensagens humanas também passam pela política: um vendedor não envia para contato suprimido. A inbox filtra por `ConversationState` e destaca conversas em `HUMAN_PENDING`.

**Cenários negativos:** a mesma mensagem recebida duas vezes gera um único registro; qualquer tentativa de envio automático em `HUMAN_PENDING`, `HUMAN_ACTIVE`, `AUTOMATION_PAUSED` ou `CLOSED` é bloqueada; envio humano para contato suprimido retorna `422`.


### 3.9. Notificações (`notifications`)

- FR-NOTIF-001 — Notificação in-app de handoff, Ollama indisponível e falha de fila (Deve).
- FR-NOTIF-002 — Notificação por e-mail e push (Pós-MVP).

**Comportamento:** as notificações são produzidas por consumidores de eventos de domínio, não pelo código que causa o evento. O handoff notifica o responsável (ou todos os `sales` quando não há responsável) em até um ciclo de fila. A falha repetida de um job ou a indisponibilidade do Ollama notifica `owner` e `admin`.

**Cenários negativos:** um usuário não lê notificações de outra organização; o mesmo evento reprocessado não gera notificação duplicada.


### 3.10. Consentimento e supressão (`compliance`)

- FR-COMP-001 — Registro de permissão de contato com evidência e base legal (Deve).
- FR-COMP-002 — Opt-out permanente aplicado antes de qualquer envio (Deve).
- FR-COMP-003 — Retenção: expiração do conteúdo do Google e de dados pessoais (Deve).

**Comportamento:** a permissão de contato registra canal, base legal, evidência (texto ou referência), autor e data; é pré-condição de `QUALIFIED` → `CONTACT_ALLOWED`. A supressão é criada na mesma transação que leva o lead a `OPTED_OUT` e não tem rota de exclusão. Um job diário remove ou recarrega campos do Google com `expires_at` vencido; o prazo exato depende dos termos vigentes da Places API, ainda pendentes de confirmação (ADR-04).

**Cenários negativos:** `CONTACT_ALLOWED` sem permissão registrada retorna `409`; envio após opt-out é bloqueado em todos os caminhos (campanha, resposta automática, mensagem humana).


### 3.11. Agente de IA (`ai`)

- FR-AI-001 — Ollama configurado por variável de ambiente, com teste de conexão (Deve).
- FR-AI-002 — Classificação de intenção e objeções (`AIClassification`) (Deve).
- FR-AI-003 — Sugestão de resposta com citações do playbook (`SuggestedReply`) (Deve).
- FR-AI-004 — Base de conhecimento e playbooks versionados indexados no txtai (Deve).
- FR-AI-005 — Simulador e avaliação de conversas com cenários de regressão (Deve).

**Comportamento:** o AI Engine é um serviço FastAPI interno, sem estado de negócio, chamado apenas pelo backend com token interno. O txtai roda como biblioteca dentro dele (ADR-05), com índice persistido em volume. Toda chamada gera um registro em `ai.ai_runs` (modelo, latência, versão do playbook, resultado validado). Saída fora do schema é tratada pelo backend como `HANDOFF` com motivo `AI_UNAVAILABLE`.

**Cenários negativos:** o teste de provedor não aceita URL vinda do cliente (proteção contra SSRF); preço fora do catálogo gera a flag `PRICE_NOT_IN_CATALOG`; o índice precisa sobreviver ao reinício do container.


### 3.12. Website Studio (`website-studio`)

- FR-STUDIO-001 — Instanciar template próprio ou licenciado e exportar código (Pós-MVP).
- FR-STUDIO-002 — Associar oportunidade ganha a um template e criar o projeto do cliente, sem editor (Deve, Fase 1.2).

**PENDENTE:** o Website Studio está fora do MVP e sem contrato; telas SCR-040 a SCR-046, entidades `studio.*` e endpoints serão especificados depois da decisão sobre licenciamento de templates (ADR-11, ainda proposta).


### 3.13. Administração (`admin`)

- FR-ADMIN-001 — Configurações da organização: identidade comercial, catálogo de serviços e preços informados por humano, tabela de preços da Places (Deve).
- FR-ADMIN-003 — Tela Configurações (`/configuracoes`, abas `?tab=`) (Deve): nome do próprio usuário (`PATCH /v1/users/me`), site da organização (`PATCH /v1/organizations/current`, owner/admin) e nome comercial, apresentação e regiões editados no rascunho do agente (FR-ADMIN-002, fonte única, sem segundo cadastro).

**Comportamento:** o catálogo de serviços é a única fonte de preço que o AI Engine recebe (campo `catalog` de `SuggestRequest`). A tabela de preços da Places, mantida por `owner` ou `admin` a partir da tabela oficial vigente, alimenta `estimated_cost`; sem tabela configurada, a estimativa mostra apenas o número de chamadas. Os limites `PROSPECTING_MAX_CALLS_PER_SEARCH` e `PROSPECTING_DAILY_CALL_LIMIT` definem o teto máximo; a organização pode configurar valores menores.

**Cenários negativos:** `sales` ou `viewer` alterando configurações recebe `403`; preço de serviço vazio é aceito, mas impede a IA de citar valores para aquele serviço.


### 3.14. Integrações (`integrations`)

- FR-INT-001 — Canal de mensagens via gateway substituível (Deve como interface).
- FR-INT-002 — Chaves Google separadas: servidor (Places, restrita por IP) e navegador (Maps JavaScript, restrita por referrer) (Deve).
- FR-INT-003 — Conexão da sessão WhatsApp (Baileys) por QR Code ou código de pareamento (Deve): só owner/admin da organização dona da sessão do gateway; QR e código só em `GET /v1/messaging/whatsapp/pairing` (`Cache-Control: no-store`), nunca em log, banco, Redis ou auditoria; `MESSAGING_PROVIDER=simulated` ou gateway simulado → 409 `REAL_SESSION_DISABLED`; conectar não envia mensagem nem habilita envio.

**Comportamento:** o backend define uma porta `MessagingGateway` com operações de envio e de recebimento normalizado; no MVP técnico existe apenas um adaptador simulado que grava `messaging.delivery_events` sem enviar nada. O provedor real (oficial ou não oficial) depende de ADR-07. A chave de servidor nunca sai do backend; a chave de navegador é a única exposta ao frontend.

**Cenários negativos:** varredura de segredos (gitleaks) falha o CI se uma chave aparecer em código ou commit; logs mascaram cabeçalhos de autenticação.


### 3.15. Eventos e agendamentos (`events`)

- FR-EVT-001 — Outbox de eventos de domínio e jobs BullMQ idempotentes (Deve).

**Comportamento:** a mudança de estado e o evento correspondente são gravados na mesma transação em `core.domain_events`; um publicador lê a outbox e enfileira os jobs. Busca de prospecção, geração de rascunhos, envio agendado, indexação de conhecimento, simulações e expiração de dados rodam como jobs no processo `worker`. Detalhe na §10.6.

**Cenários negativos:** reprocessar o mesmo evento não duplica efeito; job que falha além do limite de tentativas vai para a fila de falhas e gera notificação.


### 3.16. Busca e filtros (`search`)

- FR-SRCH-001 — Busca global em leads, oportunidades e conversas (Pode).

**PENDENTE:** a busca global só será especificada depois que as listas do MVP (leads, funil e inbox) estiverem estáveis; até lá, cada tela oferece apenas os próprios filtros (status, tag, estado da conversa).


### 3.17. Analytics (`analytics`)

- FR-ANALYTICS-001 — Painel com métricas derivadas de eventos reais (Deve).

**Comportamento:** `GET /v1/analytics/summary` calcula os indicadores da §1.6 a partir de `core.domain_events` e `core.audit_log`, por período e por organização. Nenhum número é digitado ou estimado: se não houver eventos, o painel mostra estado vazio.

**Cenários negativos:** métrica sem evento de origem não é exibida; o mesmo período consultado duas vezes retorna os mesmos números.


## 4. Requisitos Não-Funcionais (NFR-001..009)

As definições e a forma de verificação estão na [tabela de NFRs](rastreabilidade.md#requisitos-não-funcionais). Resumo e onde cada uma pesa neste SDD:

| ID | Tema | Onde se aplica |
|---|---|---|
| NFR-001 | Responsividade em desktop, tablet e mobile; WCAG 2.2 AA | §8.3, §9 (notas de responsividade), §12.1 (axe e viewports 320/768/1280) |
| NFR-002 | Desempenho e observabilidade com `requestId`; metas após linha de base | §18 |
| NFR-003 | Autenticação, isolamento por organização e auditoria | §2.2, §3.3, testes de IDOR |
| NFR-004 | Português do Brasil com i18n extensível | §9 (textos de estado vazio e erro) |
| NFR-005 | LGPD: base legal, retenção, opt-out e proteção de credenciais | §3.10, §10.4 |
| NFR-006 | Containers com healthcheck e dados persistentes | §16, §22.1 |
| NFR-007 | IA governada: não decide envio, preço nem handoff | §10.3, §10.7 |
| NFR-008 | Testes automatizados em CI | §12 |
| NFR-009 | Deploy reproduzível por imagem versionada | §16 |


## 5. Arquitetura de Alto Nível

A arquitetura planejada tem quatro runtimes em containers independentes (ADR-03): frontend Next.js, backend NestJS em monólito modular (ADR-01) com um processo `worker` da mesma imagem, AI Engine em FastAPI com Ollama e txtai (ADR-05), e a infraestrutura PostgreSQL e Redis. A prospecção é um módulo do backend, não um serviço à parte (ADR-04). Versões e configuração por pasta estão em [plano-fundacao.md](plano-fundacao.md).


### 5.1. Visão macro

```mermaid
flowchart LR
  U[Navegador] -->|HTTP local, porta 3100| FE[frontend Next.js]
  FE -->|REST /v1, porta 3101| BE[backend NestJS]
  U -->|Maps JavaScript, chave de navegador| GM[Google Maps]
  BE --> PG[(PostgreSQL)]
  BE --> RD[(Redis / BullMQ)]
  WK[worker NestJS] --> RD
  WK --> PG
  WK -->|field mask e teto de custo| GP[Places API New]
  BE -->|token interno, rede internal| AI[AI Engine FastAPI + txtai]
  WK --> AI
  AI --> OL[Ollama no host ou container opcional]
  WK -->|porta MessagingGateway| GW[gateway de mensageria PENDENTE]
```

As redes Docker separam `edge` (frontend e backend, com saída para a Places API) de `internal` (backend, worker, PostgreSQL, Redis, AI Engine e Ollama, sem saída); o AI Engine também usa `ai_egress` para alcançar o Ollama do host, e o worker entra em `edge` para jobs da Places. Somente frontend e backend publicam portas, e apenas em `127.0.0.1`. O AI Engine não tem porta publicada no host, não acessa o banco e não conhece o canal de mensagens.


### 5.2. Decisões estruturais (detalhe nos ADRs, §15)

| Tema | Decisão para o planejamento | ADR | Status |
|---|---|---|---|
| Forma do backend | Monólito modular NestJS, um módulo por domínio da §3 | ADR-01 | Aceita para planejamento |
| Persistência | PostgreSQL com Prisma; schemas lógicos `core`, `prospecting`, `crm`, `messaging`, `ai` | ADR-02 | Aceita para planejamento |
| Implantação | Um container por runtime, com healthcheck e volumes nomeados | ADR-03 | Aceita para planejamento |
| Prospecção | Módulo `prospecting` do backend, usando leads-google-automation como referência de código | ADR-04 | Aceita; retenção da Places PENDENTE |
| IA local | Ollama para LLM; txtai como biblioteca versionada dentro do AI Engine | ADR-05 | Aceita para planejamento |
| Orquestração | Motor determinístico no backend decide transições e envios; nenhum agente de IA envia mensagem | ADR-06 | Aceita para planejamento |
| Mensageria | Porta substituível com adaptador simulado; provedor real em aberto | ADR-07 | Proposta |
| Interface | Design System a partir da marca aprovada e dos logotipos existentes | ADR-10 | Aceita para planejamento |


## 6. Modelo de Dados

As entidades canônicas estão listadas na [rastreabilidade](rastreabilidade.md#entidades-nomes-canônicos) e o detalhe de campos, índices e relações fica em [DATABASE.md](../DATABASE.md). Esta seção registra, por entidade, finalidade, restrições-chave e requisitos atendidos. Regras transversais: toda entidade de negócio tem `organization_id`; identificadores são UUID; datas em UTC; campos vindos do Google têm `expires_at`; nenhuma tabela guarda segredo. Os títulos das subseções preservam o nome histórico; quando o nome canônico difere, ele aparece no corpo.

| Schema | Responsabilidade | Subseções |
|---|---|---|
| `core` | Identidade, organização, papéis, auditoria, outbox, configurações, permissões e supressões de contato | 6.1 a 6.6, 6.16, 6.30, 6.36, 6.37 |
| `prospecting` | Execuções de busca, empresas, proveniência e leads | 6.7 a 6.9 |
| `crm` | Campanhas, oportunidades, histórico, atividades, notas, score, qualificação e propostas | 6.10 a 6.18, 6.32 |
| `messaging` | Conversas, participantes, mensagens, handoffs, entregas e notificações | 6.19 a 6.25 |
| `ai` | Execuções de IA, base de conhecimento e cenários de treinamento | 6.26, 6.27 |
| `studio` (Pós-MVP) | Templates, sites de clientes, mídias, exportações e deploy | 6.28, 6.29, 6.31, 6.33, 6.34 |


### 6.1. `core.enums` — enums compartilhados

Os enums do banco espelham exatamente os JSON Schemas: `LeadStatus` (11 valores), `ConversationState` (5), `AgentAction` (4), além dos enums internos de `HumanHandoff` (`reason` e `state`) e do status de execução de busca (`QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `BUDGET_EXCEEDED`). Um teste de contrato compara o enum do Prisma com o schema correspondente em [schemas/](../contracts/schemas/); qualquer divergência falha a CI. Requisitos: FR-LEAD-004, FR-MSG-001, FR-MSG-004.


### 6.2. `core.users` — identidade

Representa a pessoa autenticada, independente de organização: nome de exibição, e-mail único e a assinatura comercial de FR-USER-001. Não guarda senha enquanto o provedor de identidade não for escolhido. O vínculo com organizações fica em `core.memberships` (papel por organização, único por par usuário–organização), que também não tem subseção própria e é a base do RBAC de FR-ACCESS-001 e FR-AUTH-003.


### 6.3. `core.contact_permissions` — permissões de contato

Registra a autorização para contatar um lead em um canal: base legal, evidência, autor, data de registro e eventual validade. É pré-condição verificada na transição `QUALIFIED` → `CONTACT_ALLOWED` e de novo no momento de cada envio. Registros não são apagados; uma revogação cria novo registro. Requisitos: FR-COMP-001, FR-MSG-004.


### 6.4. `core.domain_events` — outbox

Tabela de outbox: cada linha é um evento de domínio (tipo, agregado, carga útil sem segredo, data de criação e de publicação) gravado na mesma transação da mudança que o originou. Serve também de fonte para analytics. Restrição: um evento é publicado no máximo uma vez por consumidor, controlado por chave de deduplicação. Requisitos: FR-EVT-001, FR-ANALYTICS-001.


### 6.5. `core.webhook_endpoints` — webhooks

**PENDENTE:** a tabela só faz sentido quando houver webhooks de entrada do gateway de mensageria ou de saída para clientes; ambos dependem de ADR-07 e não têm requisito no MVP.


### 6.6. `crm.organizations` — organizações

O nome canônico é `core.organizations`: o tenant de todo o sistema. Guarda nome, identidade comercial usada nas mensagens, preferências de horário e limites de custo da organização. É criada no onboarding (FR-AUTH-002) e referenciada por `organization_id` em todas as entidades de negócio (FR-ACCESS-002).


### 6.7. `prospecting.companies` — empresas

Empresa encontrada pela Places API, única por `(organization_id, place_id)`. Guarda nome, endereço, localização, tipos, status do negócio e, após Place Details, site, telefone, avaliação e contagem de avaliações, todos com `fetched_at` e `expires_at`. A política exata de retenção desses campos está pendente (ADR-04) e bloqueia a migration desta tabela. As execuções que encontram empresas ficam em `prospecting.search_runs` (estimativa, status, chamadas feitas e candidatos), sem subseção própria. Requisitos: FR-PROS-001, FR-PROS-004, FR-PROS-005, FR-COMP-003.


### 6.8. `prospecting.lead_sources` — fontes

Proveniência de cada dado: fonte (`google_places`), execução de origem, field mask exata da chamada (`fields_requested`), data de coleta e data de expiração. Permite auditar custo e cumprir a expiração de conteúdo. Requisitos: FR-PROS-003, FR-COMP-003.


### 6.9. `prospecting.leads` — leads

O lead é a empresa sob gestão comercial da organização: `LeadStatus`, responsável, tags, vínculo com a empresa e com o score vigente. Único por empresa na organização, o que garante a deduplicação da importação. O status só muda pela FSM. Requisitos: FR-LEAD-001, FR-LEAD-003, FR-LEAD-004.


### 6.10. `crm.campaigns` — campanhas

Campanha de contato com nome, canal, playbook usado, estado (rascunho, aprovada, agendada, concluída), janela de horário e limite de taxa. Guarda quem aprovou e quando. Requisitos: FR-CAMP-001 a FR-CAMP-003.


### 6.11. `crm.campaign_leads` — leads da campanha

Participação de um lead em uma campanha: rascunho de mensagem, `run_id` da IA que o gerou, edição humana, situação de envio e motivo de recusa quando o lead é inelegível. Único por par campanha–lead. Requisitos: FR-CAMP-001, FR-CAMP-002.


### 6.12. `crm.opportunities` — negociações

Oportunidade comercial ligada a um lead: estágio do funil, valor estimado informado por humano, responsável e datas. O conjunto de estágios e sua relação com `LeadStatus` ainda não estão no contrato. Requisitos: FR-CRM-001.


### 6.13. `crm.stage_history` — transições

Histórico imutável de transições de `LeadStatus` e de estágio da oportunidade: de, para, ator (usuário ou sistema), motivo e data. Nunca é atualizado nem apagado. Requisitos: FR-LEAD-004, FR-CRM-001.


### 6.14. `crm.activities` — atividades

Ligações, reuniões e tarefas registradas por humanos em uma oportunidade, com autor, tipo, data prevista e data de conclusão. Requisito: FR-CRM-002.


### 6.15. `crm.notes` — notas

Texto livre de usuários sobre lead ou oportunidade, com autor e data. Notas são dados pessoais em potencial e entram na política de retenção. Requisitos: FR-LEAD-003, FR-CRM-002.


### 6.16. `crm.contact_suppressions` — não contatar

O nome canônico é `core.contact_suppressions`. Lista de contatos que não podem receber mensagens, com canal, identificador normalizado do contato, origem (classificação confirmada ou ação de usuário) e data. Não existe exclusão: nem rota, nem operação de banco prevista. É criada na mesma transação da transição para `OPTED_OUT`. Requisito: FR-COMP-002.


### 6.17. `crm.lead_scores` — pontuação

Cada cálculo de score gera uma linha com valor de 0 a 100, `score_breakdown` (regra, pontos e motivo) e `rules_version`. O score vigente do lead é o mais recente; os anteriores ficam para auditoria e comparação de versões de regra. Requisito: FR-LEAD-002.


### 6.18. `crm.lead_qualifications` — diagnóstico

Diagnóstico qualitativo da presença digital: sinais (`has_website`, `website_is_social_only`, `has_phone`, `website_reachable`), observações do vendedor e oportunidades de serviço identificadas. Separa o que foi medido do que foi interpretado por humano. Requisito: FR-LEAD-002.


### 6.19. `messaging.conversations` — conversas

Conversa com um contato em um canal: `ConversationState`, lead vinculado, responsável humano e datas da última mensagem recebida e enviada. Só o backend altera o estado, seguindo a tabela dos contratos. Requisitos: FR-MSG-001, FR-MSG-003.


### 6.20. `messaging.conversation_members` — participantes

Usuários internos que acompanham ou assumiram a conversa, com papel na conversa (responsável ou observador) e data de entrada. Usado para direcionar notificações de handoff. Requisitos: FR-MSG-003, FR-NOTIF-001.


### 6.21. `messaging.messages` — mensagens

Mensagem recebida ou enviada: direção, autor (contato, agente ou humano), texto, `external_message_id` único por canal, `run_id` da IA quando houver e situação de envio. A unicidade do identificador externo garante a ingestão idempotente. Requisitos: FR-MSG-002, FR-MSG-004.


### 6.22. `messaging.notifications` — avisos

Notificações in-app por usuário: tipo (handoff, Ollama indisponível, falha de fila), referência ao recurso, data de leitura. Geradas por consumidor de evento. Requisito: FR-NOTIF-001.


### 6.23. `messaging.push_subscriptions` — push

**PENDENTE:** inscrições de push e e-mail pertencem a FR-NOTIF-002, que é Pós-MVP e ainda não tem canal nem provedor escolhidos.


### 6.24. `messaging.handoffs` — handoff

Espelha o contrato `HumanHandoff`: motivo, quem disparou, resumo para o vendedor (marcado quando gerado por IA), contexto das últimas mensagens, responsável e estado (`PENDING`, `ACCEPTED`, `RETURNED_TO_AI`, `CANCELLED`). No máximo um handoff aberto por conversa. Requisito: FR-MSG-003.


### 6.25. `messaging.delivery_events` — entregas

Eventos de entrega por mensagem enviada (enfileirada, enviada, entregue, falhou), com o provedor de origem. No MVP técnico, só o adaptador simulado grava aqui. Requisitos: FR-CAMP-003, FR-INT-001.


### 6.26. `ai.ai_runs` — execuções do agente

Registro de cada chamada ao AI Engine: tipo (classificação, sugestão, simulação), modelo, versão do playbook, latência, resultado validado e motivo de falha. Não guarda segredos; o texto das mensagens segue a política de retenção. Os cenários usados no simulador ficam em `ai.training_scenarios` (turnos, intenção esperada, ação esperada), sem subseção própria. Requisitos: FR-AI-002, FR-AI-003, FR-AI-005.


### 6.27. `ai.knowledge_documents` — base de conhecimento

Documentos autorizados e playbooks, com tipo (`playbook`, `faq`, `service`, `policy`), versão inteira crescente, autor e situação de indexação. O texto indexado vive no índice txtai do volume `txtai_indexes`; o banco guarda a versão de referência citada em `SuggestedReply.citations`. Requisito: FR-AI-004.


### 6.28. `studio.template_catalog` — templates

**PENDENTE:** o catálogo de templates próprios ou licenciados depende da decisão de licenciamento (ADR-11) e só será modelado no Website Studio Pós-MVP.


### 6.29. `studio.client_sites` — sites de clientes

**PENDENTE:** a instância de site por cliente depende do fluxo proposta → projeto, que ainda não tem requisito detalhado além de FR-STUDIO-001.


### 6.30. `core.audit_log` — auditoria

Trilha imutável de ações sensíveis: ator, ação, alvo, valores antes e depois (sem segredos), `requestId` e data. Retenção mais longa que a dos dados operacionais, a definir com a política de LGPD. Requisitos: FR-ACCESS-003, FR-ANALYTICS-001.


### 6.31. `studio.site_exports` — exportações

**PENDENTE:** o formato de exportação (repositório, arquivo compactado ou ambos) e a verificação de licença dos componentes exportados ainda não foram discutidos.


### 6.32. `crm.proposals` — propostas

Proposta comercial de uma oportunidade: itens do catálogo, valores digitados por humano, validade, situação (rascunho, enviada, aceita, recusada) e autor. A IA pode sugerir texto, nunca valor. Requisito: FR-CRM-003.


### 6.33. `studio.media_assets` — mídias

**PENDENTE:** o armazenamento de imagens e arquivos dos sites exige decidir onde ficam os binários (volume local ou armazenamento de objetos), decisão adiada para o Website Studio.


### 6.34. `studio.deployments` — deploy

**PENDENTE:** publicar sites de clientes está fora do escopo até o Fareja.AI ter uma estratégia de hospedagem própria; nenhum provedor de deploy foi avaliado.


### 6.35. `Migrations e seeds` — governança de schema

O schema Prisma fica em `database/prisma/schema.prisma` e as migrations em `database/prisma/migrations/`, com `prisma.config.ts` no backend apontando para eles. Regras: migrations só são aplicadas em banco descartável durante o desenvolvimento e em deploy controlado; nada de `reset` fora de banco de teste; seeds contêm apenas dados fictícios; o uso de `multiSchema` do Prisma 7.10 precisa ser validado na fundação, com fallback para prefixo de tabela. Comandos planejados em [plano-fundacao.md](plano-fundacao.md), §5.


### 6.36. `core.role_grants` — permissões

Esta entidade não faz parte do modelo canônico: o papel do usuário em cada organização é um campo de `core.memberships`, e a matriz da §2.2 é aplicada em código. Uma tabela de concessões só será criada se papéis customizados (hoje fora do RBAC, §2.4) entrarem no escopo.


### 6.37. `core.app_settings` — configurações

Configurações por organização: identidade comercial, catálogo de serviços com preços informados por humano, tabela de preços da Places com versão, limites de custo menores que os do ambiente, limiar de confiança da IA e habilitação de resposta automática. Toda alteração gera evento de auditoria. Requisitos: FR-ADMIN-001, FR-PROS-002, FR-AI-001.


## 7. Catálogo de Endpoints

A definição completa das rotas, parâmetros, corpos e respostas está nos contratos [openapi.backend.v1.yaml](../contracts/openapi.backend.v1.yaml) (API pública consumida pelo frontend) e [openapi.ai-engine.v1.yaml](../contracts/openapi.ai-engine.v1.yaml) (API interna consumida só pelo backend). Regras comuns a todas as rotas de negócio: sessão autenticada, escopo da organização ativa, erros em `ProblemDetails` com `code` estável e `requestId`, paginação por `cursor` e `Idempotency-Key` obrigatória em comandos com efeito externo. Nenhuma rota está implementada.

| Grupo | Tag OpenAPI | Subseção | Rotas no contrato |
|---|---|---|---|
| Sessão | `auth` | 7.1 | 1 |
| Perfil | — | 7.2 | 0 (edição pendente) |
| Organização e membros | `organizations` | 7.3 | 3 operações |
| Leads | `leads` | 7.4 | 4 operações |
| Campanhas | `campaigns` | 7.5 | 5 operações |
| Oportunidades | `crm` | 7.6 | 5 operações |
| Conversas | `conversations` | 7.7 | 6 operações |
| Compliance | `compliance` | 7.8 | 3 operações |
| Notificações | `notifications` | 7.9 | 1 operação |
| Prospecção | `prospecting` | 7.10 | 7 operações |
| IA e conhecimento | `ai`, `knowledge` e AI Engine | 7.11 | 4 operações públicas e 7 internas |
| Saúde e analytics | `health`, `analytics` | 7.15 | 2 operações |


### 7.1. Auth (`auth`)

- `GET /v1/auth/session` — usuário, organização ativa e papel; `401` sem sessão (FR-AUTH-001, FR-ACCESS-001).

O esquema de segurança `session` está declarado como bearer apenas para permitir o contrato; o mecanismo real (cookie de sessão do NestJS ou token de provedor externo) e as rotas de login e logout dependem da escolha do provedor de identidade.


### 7.2. Usuários (`users`)

O perfil é lido pela mesma rota de sessão (`GET /v1/auth/session`) e a lista de membros está no grupo de organizações (§7.3).

**PENDENTE:** não há rota para editar nome e assinatura (FR-USER-001); ela será acrescentada ao contrato junto com as rotas de autenticação, quando o provedor de identidade for decidido.


### 7.3. Organizações (`organizations`)

- `POST /v1/organizations` — cria a organização no primeiro acesso; o criador vira `owner` (FR-AUTH-002).
- `GET /v1/organizations/current/members` — membros e papéis da organização ativa.
- `POST /v1/organizations/current/members` — convite com papel; `403` para `sales` e `viewer` (FR-AUTH-003).

Alteração e remoção de membro ainda não estão no contrato; quando entrarem, seguem a matriz da §2.2 e geram evento de auditoria.


### 7.4. Leads (`leads`)

- `GET /v1/leads` — tabela com filtros por `status` e `tag`, paginada (FR-LEAD-003).
- `GET /v1/leads/{leadId}` — lead com `score_breakdown` e histórico; `404` fora da organização (FR-LEAD-002).
- `PATCH /v1/leads/{leadId}` — tags e notas; não altera status (FR-LEAD-003).
- `POST /v1/leads/{leadId}/transitions` — transição de `LeadStatus` com `to` e `reason`; `409` fora da tabela (FR-LEAD-004).

A importação de candidatos como leads pertence ao grupo de prospecção (§7.10), porque depende da execução que os encontrou.


### 7.5. Campanhas (`campaigns`)

- `GET /v1/campaigns` e `POST /v1/campaigns` — lista e criação; `422` quando algum lead é inelegível (FR-CAMP-001).
- `POST /v1/campaigns/{campaignId}/drafts` — enfileira a geração de rascunhos pela IA local (FR-CAMP-002).
- `POST /v1/campaigns/{campaignId}/approval` — aprovação humana obrigatória (FR-CAMP-002).
- `POST /v1/campaigns/{campaignId}/schedule` — agendamento com `Idempotency-Key`; `409` se não aprovada (FR-CAMP-003).


### 7.6. Oportunidades (`crm`)

- `GET /v1/opportunities` e `POST /v1/opportunities` — funil por estágio e criação (FR-CRM-001).
- `PATCH /v1/opportunities/{opportunityId}/stage` — movimento de estágio com registro em histórico; `409` se inválido (FR-CRM-001).
- `POST /v1/opportunities/{opportunityId}/activities` — atividades e notas (FR-CRM-002).
- `POST /v1/opportunities/{opportunityId}/proposals` — proposta com valor humano (FR-CRM-003).


### 7.7. Conversas (`conversations`) — REST + eventos

- `GET /v1/conversations` — inbox com filtro por `state` (FR-MSG-001).
- `GET /v1/conversations/{conversationId}/messages` — mensagens paginadas.
- `POST /v1/conversations/{conversationId}/messages` — envio humano, sempre pela política do backend; `202` enfileirado, `409`/`422` bloqueado (FR-MSG-004).
- `POST /v1/conversations/{conversationId}/handoff` — handoff manual, atômico com `HUMAN_PENDING` (FR-MSG-003).
- `POST /v1/conversations/{conversationId}/handoff/accept` — vendedor assume; estado `HUMAN_ACTIVE`.
- `POST /v1/conversations/{conversationId}/automation` — pausar, retomar ou devolver à IA (`AI_ACTIVE` ou `AUTOMATION_PAUSED`), auditado.

**PENDENTE:** a metade "eventos" do grupo não está no contrato: faltam o webhook de entrada do gateway (depende de ADR-07) e o canal de atualização em tempo real da inbox (polling, SSE ou WebSocket ainda não escolhido).


### 7.8. Consentimento (`compliance`)

- `POST /v1/compliance/permissions` — registra permissão de contato com evidência e base legal (FR-COMP-001).
- `GET /v1/compliance/suppressions` — lista de supressões da organização.
- `POST /v1/compliance/suppressions` — opt-out permanente; não existe `DELETE` (FR-COMP-002).

A expiração de dados (FR-COMP-003) não tem rota: é um job interno do worker.


### 7.9. Notificações (`notifications`)

- `GET /v1/notifications` — alertas in-app do usuário (FR-NOTIF-001).

Marcar como lida ainda não está no contrato; enquanto isso, a leitura é derivada da abertura do recurso referenciado. E-mail e push (FR-NOTIF-002) não têm rota por serem Pós-MVP.


### 7.10. Prospecção (`prospecting`)

- `POST /v1/prospecting/estimates` — estimativa sem chamar o Google; `422` para parâmetros fora dos limites (FR-PROS-002).
- `POST /v1/prospecting/searches` — executa a estimativa confirmada; `202` com execução enfileirada, `409` sem estimativa válida, `429` por teto (FR-PROS-001).
- `GET /v1/prospecting/searches` — histórico de execuções (FR-PROS-006).
- `GET /v1/prospecting/searches/{runId}` — estado da execução.
- `GET /v1/prospecting/searches/{runId}/candidates` — página de `LeadCandidate` para mapa e lista (FR-PROS-004).
- `POST /v1/prospecting/candidates/{placeId}/details` — Place Details e verificação HTTP do site; `429` por teto (FR-PROS-005).
- `POST /v1/prospecting/searches/{runId}/import` — importa de 1 a 200 `place_ids`, devolvendo `created` e `duplicates` (FR-LEAD-001).


### 7.11. IA e treinamento (`ai`)

**Backend (público):**

- `POST /v1/ai/providers/test` — testa o Ollama configurado no servidor; não aceita URL (FR-AI-001).
- `POST /v1/ai/simulations` — enfileira cenários de simulação e regressão (FR-AI-005).
- `GET /v1/knowledge/documents` e `POST /v1/knowledge/documents` — documentos e playbooks versionados, enviados para indexação (FR-AI-004).

**AI Engine (interno, rede Docker, `Authorization: Bearer` com `AI_INTERNAL_TOKEN`):**

- `GET /health` — estado do processo, do Ollama e do índice.
- `POST /v1/providers/check` — testa somente `OLLAMA_BASE_URL`.
- `POST /v1/classify` — devolve `AIClassification` (FR-AI-002).
- `POST /v1/suggest-reply` — devolve `SuggestedReply` com citações e `recommended_action` (FR-AI-003).
- `POST /v1/knowledge/index` e `POST /v1/knowledge/search` — indexação e busca híbrida no txtai (FR-AI-004).
- `POST /v1/simulations/run` — avalia cenários e devolve resultado por cenário (FR-AI-005).

O AI Engine não tem nenhuma rota de envio de mensagem nem de transição de estado.


### 7.12. Website Studio (`website-studio`)

Rotas de catálogo e associação contratadas na Fase 1.2 para FR-STUDIO-002: `GET /v1/studio/templates`, `GET /v1/studio/projects` e `POST /v1/studio/projects` (somente oportunidade ganha). **PENDENTE:** editor, sites de clientes e exportação (FR-STUDIO-001, ADR-11).


### 7.13. Admin (`admin`)

**PENDENTE:** as rotas de configurações da organização (catálogo de serviços, tabela de preços da Places, limites de custo, limiar de confiança e resposta automática) exigidas por FR-ADMIN-001 ainda não foram escritas no OpenAPI do backend.


### 7.14. Projetos (`projects`)

**PENDENTE:** as telas de projetos (SCR-050 e SCR-051) existem no catálogo, mas o requisito correspondente ainda não foi definido na rastreabilidade, então não há base para contratar rotas.


### 7.15. Observabilidade (`observability`)

- `GET /v1/health` — sem autenticação; devolve `status` (`ok`, `degraded`, `down`) e `checks` de banco, Redis e AI Engine. Usado pelo healthcheck do container.
- `GET /v1/analytics/summary` — indicadores derivados de eventos reais (FR-ANALYTICS-001).

Métricas técnicas (latência, filas, erros) não são expostas por rota pública no MVP; o formato de exportação está descrito na §18.


## 8. Fluxos de Navegação e Rotas

Os fluxos de tela seguem o caminho principal do produto:

1. **Prospectar:** nova busca → estimativa de custo → confirmação → acompanhamento do job → mapa e lista → seleção → Place Details → importação.
2. **Qualificar:** tabela de leads → detalhe do lead (score explicado, sinais de presença digital) → registro de permissão → `CONTACT_ALLOWED`.
3. **Abordar:** campanha → rascunhos da IA → edição e aprovação → agendamento.
4. **Conversar:** inbox → conversa com inspetor de IA → aceitar sugestão como rascunho ou responder manualmente → handoff quando necessário.
5. **Negociar:** funil kanban → atividades → proposta com valor humano → `WON` ou `LOST`.
6. **Configurar e treinar:** organização e equipe → integrações e compliance → provedor de IA → base de conhecimento e playbooks → simulador e avaliações.


### 8.1. Route map — `frontend/` (Next.js App Router)

Os segmentos de primeiro nível vêm do [plano de fundação](plano-fundacao.md), §3.1; os subcaminhos são proposta deste SDD.

| Rota | Grupo | Tela |
|---|---|---|
| `/login`, `/onboarding` | `(auth)` | SCR-001 |
| `/dashboard` | `(app)` | SCR-002 |
| `/prospeccao` | `(app)` | SCR-010 |
| `/prospeccao/buscas/[runId]` | `(app)` | SCR-011 e SCR-012 (painel lateral) |
| `/prospeccao/buscas/[runId]/importar` | `(app)` | SCR-014 |
| `/prospeccao/historico` | `(app)` | SCR-013 |
| `/leads`, `/leads/[leadId]` | `(app)` | SCR-020, SCR-021 |
| `/crm`, `/crm/propostas` | `(app)` | SCR-022, SCR-024 |
| `/campanhas`, `/campanhas/[campaignId]` | `(app)` | SCR-023 |
| `/conversas`, `/conversas/[conversationId]` | `(app)` | SCR-030, SCR-031 |
| `/ai-studio/provedor`, `/ai-studio/conhecimento`, `/ai-studio/playbooks` | `(app)` | SCR-032, SCR-033, SCR-034 |
| `/ai-studio/simulador`, `/ai-studio/avaliacoes` | `(app)` | SCR-035, SCR-036 |
| `/analytics` | `(app)` | SCR-060 (segmento ainda não listado no plano) |
| `/configuracoes/organizacao`, `/configuracoes/integracoes` | `(app)` | SCR-070, SCR-071 |

Website Studio e Projetos não têm rota no MVP. O mapa do Google é carregado por import dinâmico apenas nas rotas de prospecção.


### 8.2. Guards de rota (front)

- Sem sessão (`401` em `GET /v1/auth/session`): redireciona para `/login` preservando o destino.
- Sessão sem organização: redireciona para `/onboarding`; nenhuma rota de `(app)` é renderizada.
- Papel sem permissão para a tela inteira (por exemplo, `viewer` em `/configuracoes/integracoes`): mostra página de acesso negado; para ações pontuais, o botão fica desabilitado com explicação.
- Recurso de outra organização ou inexistente: página de não encontrado, refletindo o `404` do backend.
- Qualquer `403` inesperado da API invalida o cache de sessão e recarrega o papel, porque o papel pode ter mudado.

Os guards do frontend melhoram a experiência; a autorização real é sempre a do backend (FR-ACCESS-001).


### 8.3. Navegação principal (barra lateral e menu mobile)

- **Desktop (≥1280 px):** barra lateral fixa com os grupos Visão geral, Prospecção, CRM e vendas (Leads, Funil, Campanhas, Propostas), Agente de IA (Conversas, AI Studio), Analytics e Configurações.
- **Tablet (768 px):** a barra lateral recolhe para ícones com rótulo acessível e expande sob demanda.
- **Mobile (320 px):** barra inferior com Dashboard, Prospecção, Leads, Conversas e "Mais"; os demais itens ficam no menu "Mais".
- **Indicadores:** o item Conversas mostra a contagem de conversas em `HUMAN_PENDING`; o sino de notificações fica no cabeçalho em todos os tamanhos.
- **Acessibilidade:** navegação inteira por teclado, item ativo anunciado com `aria-current` e foco visível com contraste AA (NFR-001).


## 9. Catálogo de Telas

O catálogo tem 31 telas, com IDs definidos na [rastreabilidade](rastreabilidade.md#telas). As subseções agrupam telas por tarefa do usuário; todas usam os tokens do Design System da marca (ADR-10, [DESIGN.md](../DESIGN.md)), textos em português do Brasil e os três estados obrigatórios (vazio, carregando e erro).

| Módulo | Telas | IDs | Subseções |
|---|---:|---|---|
| Visão geral | 2 | SCR-001, SCR-002 | 9.1, 9.2 |
| Prospecção | 5 | SCR-010 a SCR-014 | 9.3, 9.4, 9.5 |
| CRM e vendas | 5 | SCR-020 a SCR-024 | 9.5, 9.6, 9.7 |
| Agente de IA | 7 | SCR-030 a SCR-036 | 9.8, 9.9, 9.10 |
| Website Studio | 7 | SCR-040 a SCR-046 | 9.12 (Pós-MVP) |
| Projetos | 2 | SCR-050, SCR-051 | 9.12 (Pós-MVP) |
| Analytics | 1 | SCR-060 | 9.2 |
| Configurações | 2 | SCR-070, SCR-071 | 9.11 |
| **Total** | **31** | | |


### 9.1. Entrada e onboarding

- **Telas:** SCR-001 (FR-AUTH-001, FR-AUTH-002).
- **Objetivo:** autenticar o usuário e, no primeiro acesso, criar a organização com identidade comercial mínima.
- **Ações:** entrar, sair, criar organização (nome e segmento de atuação), seguir para o dashboard.
- **Estados:** vazio não se aplica; carregando durante a verificação de sessão; erro de credencial com mensagem genérica que não revela se o e-mail existe.
- **Acesso:** público até autenticar; onboarding só para usuário sem organização.
- **Responsivo:** formulário em coluna única centralizada, com logotipo vertical no mobile e horizontal a partir de 768 px.


### 9.2. Dashboard e navegação

- **Telas:** SCR-002 (FR-ANALYTICS-001, FR-NOTIF-001, FR-SRCH-001) e SCR-060 (FR-ANALYTICS-001).
- **Objetivo:** mostrar o que pede atenção agora (handoffs pendentes, falhas, custo do dia) e os indicadores do período.
- **Ações:** abrir handoff pendente, abrir notificação, trocar período do painel de analytics.
- **Estados:** vazio com convite para a primeira busca quando a organização não tem eventos; carregando com esqueletos dos cartões; erro por cartão, sem derrubar a tela inteira.
- **Acesso:** todos os papéis; `viewer` vê os mesmos números sem atalhos de ação.
- **Responsivo:** grade de cartões de quatro colunas no desktop, duas no tablet e uma no mobile; gráficos com tabela alternativa acessível.


### 9.3. Busca e prospecção

- **Telas:** SCR-010 (FR-PROS-001, FR-PROS-002) e SCR-013 (FR-PROS-006).
- **Objetivo:** montar uma busca por segmento, cidade e raio e ver, antes de gastar, quantas chamadas serão feitas e quanto custarão.
- **Ações:** preencher parâmetros, pedir estimativa, confirmar execução, acompanhar o job, reabrir busca salva (sempre com nova estimativa).
- **Estados:** vazio no histórico com explicação do custo por busca; carregando com progresso do job (`QUEUED`, `RUNNING`); erro com o `code` do backend, incluindo `BUDGET_EXCEEDED` e estimativa expirada.
- **Acesso:** `owner`, `admin` e `sales` executam; `viewer` vê apenas o histórico.
- **Responsivo:** formulário e resumo da estimativa lado a lado no desktop e empilhados no mobile; o botão de confirmação mostra o custo estimado no próprio rótulo.


### 9.4. Resultados e detalhes da empresa

- **Telas:** SCR-011 (FR-PROS-001, FR-PROS-004) e SCR-012 (FR-PROS-003, FR-PROS-004, FR-PROS-005).
- **Objetivo:** explorar candidatos no mapa Google e decidir quais detalhar e importar.
- **Ações:** filtrar por score e sinais, selecionar marcadores ou linhas, abrir painel lateral, pedir Place Details dos selecionados, ver proveniência (field mask, data de coleta e expiração).
- **Estados:** vazio quando a busca não retorna candidatos, sugerindo ampliar raio ou mudar segmento; carregando com marcadores agrupados à medida que a página chega; erro de carregamento do mapa com a lista ainda utilizável.
- **Acesso:** todos leem; `viewer` não pede Place Details.
- **Responsivo:** mapa e lista lado a lado no desktop; no mobile, alternância entre mapa e lista e painel lateral como folha inferior. Dados da Places aparecem só no mapa Google, com atribuição visível.


### 9.5. Leads e importação

- **Telas:** SCR-014 (FR-LEAD-001), SCR-020 (FR-LEAD-002, FR-LEAD-003) e SCR-021 (FR-LEAD-002, FR-LEAD-004, FR-CRM-002, FR-COMP-001).
- **Objetivo:** importar sem duplicar, priorizar pelo score explicado e conduzir o lead pelo ciclo de vida.
- **Ações:** revisar duplicados antes de importar, filtrar por status e tag, editar tags e notas, transicionar status, registrar permissão de contato, abrir conversa ou oportunidade.
- **Estados:** vazio na tabela com atalho para nova busca; carregando com linhas-esqueleto; erro `409` de transição explicado com o motivo da FSM.
- **Acesso:** edição para `owner`, `admin` e `sales`; reabertura de `LOST` só para `owner` e `admin`.
- **Responsivo:** tabela com colunas prioritárias (nome, score, status) no mobile e cartões empilhados abaixo de 768 px; o detalhamento do score abre como lista de regras e pontos.


### 9.6. Funil e oportunidades

- **Telas:** SCR-022 (FR-CRM-001, FR-LEAD-004).
- **Objetivo:** visualizar oportunidades por estágio e mover cartões com histórico registrado.
- **Ações:** arrastar cartão, mover por menu (alternativa ao arraste para teclado e leitor de tela), abrir oportunidade, registrar motivo de perda.
- **Estados:** colunas vazias com texto curto; carregando por coluna; erro `409` desfaz o movimento visualmente e explica o motivo.
- **Acesso:** `viewer` vê o funil sem arrastar.
- **Responsivo:** colunas com rolagem horizontal contida no próprio quadro (sem rolagem da página) no tablet; no mobile, uma coluna por vez com seletor de estágio.


### 9.7. Campanhas e propostas

- **Telas:** SCR-023 (FR-CAMP-001, FR-CAMP-002, FR-CAMP-003) e SCR-024 (FR-CRM-003).
- **Objetivo:** montar campanhas apenas com leads elegíveis, revisar rascunhos da IA e emitir propostas com valores humanos.
- **Ações:** escolher leads, ver motivo de inelegibilidade, gerar e editar rascunhos, aprovar, agendar; criar proposta a partir do catálogo e digitar valores.
- **Estados:** vazio quando nenhum lead está em `CONTACT_ALLOWED`, explicando o passo que falta; carregando durante a geração de rascunhos; erro quando o AI Engine está indisponível, permitindo redigir manualmente.
- **Acesso:** aprovação e agendamento para `owner` e `admin` (proposta); criação e edição para `sales`.
- **Responsivo:** editor de rascunho em painel dividido (lista e texto) no desktop e em etapas no mobile; o campo de preço da proposta nunca é preenchido por sugestão.


### 9.8. Conversas e handoff

- **Telas:** SCR-030 (FR-MSG-001, FR-NOTIF-001) e SCR-031 (FR-MSG-002, FR-MSG-003, FR-MSG-004, FR-AI-002, FR-AI-003).
- **Objetivo:** atender conversas com apoio da IA, ver por que a IA recomendou algo e assumir quando necessário.
- **Ações:** filtrar por estado, abrir conversa, ver inspetor (intenção, objeções, citações, flags, ação recomendada e decisão do backend), usar sugestão como rascunho, enviar mensagem humana, pedir ou aceitar handoff, pausar ou devolver à IA.
- **Estados:** inbox vazia com explicação de que nenhum canal real está conectado no MVP; carregando por mensagens; erro de envio com o motivo da política (supressão, estado, janela).
- **Acesso:** `viewer` lê sem enviar; os demais seguem a §2.2.
- **Responsivo:** três colunas no desktop (lista, conversa, inspetor); no tablet, o inspetor vira gaveta; no mobile, lista e conversa em telas separadas e inspetor em folha inferior. O estado `HUMAN_PENDING` tem destaque de cor e texto, não só de cor.


### 9.9. AI Studio e treinamento

- **Telas:** SCR-032 (FR-AI-001), SCR-035 (FR-AI-002, FR-AI-005) e SCR-036 (FR-AI-005).
- **Objetivo:** verificar o provedor Ollama, simular conversas e acompanhar a regressão dos cenários críticos.
- **Ações:** testar conexão (sem informar URL), executar cenários, comparar resultado esperado e obtido, abrir falhas por cenário.
- **Estados:** vazio sem cenários, com sugestão dos cenários críticos (handoff, opt-out, preço); carregando durante a execução em fila; erro quando o Ollama está inacessível, mostrando o resultado de `providers/check`.
- **Acesso:** teste de provedor para `owner` e `admin`; simulações também para `sales` (proposta).
- **Responsivo:** tabela de resultados com rolagem contida; detalhe da falha em painel abaixo da linha no mobile.


### 9.10. Conhecimento e integrações

- **Telas:** SCR-033 e SCR-034 (FR-AI-004).
- **Objetivo:** manter documentos autorizados e playbooks versionados que a IA pode citar.
- **Ações:** enviar documento, criar nova versão de playbook, ver situação de indexação, buscar trechos para conferir o que a IA recupera.
- **Estados:** vazio explicando que, sem base, a IA marca respostas como não sustentadas; carregando durante a indexação; erro de indexação com o documento afetado.
- **Acesso:** publicação para `owner` e `admin` (proposta); leitura para todos.
- **Responsivo:** lista de documentos e visualização lado a lado no desktop, empilhadas no mobile. A parte de integrações deste grupo fica na tela SCR-071, descrita na §9.11.


### 9.11. Conta e configurações

- **Telas:** SCR-070 (FR-AUTH-003, FR-USER-001, FR-ACCESS-003, FR-ADMIN-001, FR-ADMIN-003) e SCR-071 (FR-INT-001, FR-INT-002, FR-INT-003, FR-COMP-001, FR-COMP-002, FR-COMP-003, FR-ADMIN-001).
- **Objetivo:** administrar organização, equipe, perfil, catálogo, limites de custo, integrações e regras de compliance.
- **Ações:** convidar membro, alterar papel, editar assinatura, manter catálogo e tabela de preços da Places, ver estado das chaves Google e do gateway, consultar supressões e auditoria.
- **Estados:** vazio no catálogo alertando que a IA não poderá citar preços; carregando por seção; erro `403` explicado quando o papel não permite a alteração.
- **Acesso:** edição para `owner` e `admin`; `sales` edita apenas o próprio perfil; `viewer` lê.
- **Responsivo:** navegação por abas no desktop e lista de seções no mobile. Chaves nunca são exibidas, apenas "configurada" ou "ausente".


### 9.12. Website Studio e projetos

- **Telas:** SCR-040 a SCR-046 (FR-STUDIO-001) e SCR-050, SCR-051.

**PENDENTE:** as nove telas são Pós-MVP; objetivo, ações e estados só serão descritos depois que ADR-11 (templates licenciados) for decidido e que exista um requisito para Projetos.


### 9.13. Modais globais e painéis

Componentes que não têm SCR próprio, mas aparecem em várias telas:

- **Confirmação de custo:** mostra chamadas planejadas, SKU, custo estimado e saldo diário antes de executar busca ou Place Details em lote (FR-PROS-002).
- **Confirmação de opt-out:** explica que a supressão é permanente e não pode ser desfeita (FR-COMP-002).
- **Painel de handoff:** resumo para o vendedor, marcado quando gerado por IA, com últimas mensagens e botão de aceitar (FR-MSG-003).
- **Painel de notificações:** lista as notificações in-app com link para o recurso (FR-NOTIF-001).
- **Motivo obrigatório:** modal para transição para `LOST` e para devolução de conversa à IA.
- **Busca global:** reservada para FR-SRCH-001 (Pode), sem desenho até a especificação da §3.16.

Todos os modais prendem o foco, fecham com Esc, devolvem o foco ao elemento de origem e respeitam `prefers-reduced-motion`.


## 10. Regras de Negócio Críticas

As regras desta seção são as que, se violadas, causam dano real: mensagem indevida, gasto inesperado, promessa comercial falsa ou vazamento entre organizações. Todas são executadas no backend, cobertas por teste unitário antes de qualquer tela e registradas em auditoria quando mudam estado. As máquinas de estado e o motor de decisão têm fonte única em [contratos](../contracts/README.md); aqui ficam a interpretação e as regras de apoio.


### 10.1. Score e qualificação do lead

O score vai de 0 a 100 e é a soma de regras independentes, cada uma registrada em `score_breakdown` com regra, pontos e motivo. As regras abaixo vêm do `scoring.py` do repositório de referência leads-google-automation e são **proposta inicial** de limiares, a calibrar com dados do piloto. A versão inicial do conjunto se chama `score-v1` (proposta).

| Regra | Condição | Pontos | Observação |
|---|---|---:|---|
| `REVIEWS_HIGH` | `user_rating_count` > 50 | +40 | Exclusiva com a regra seguinte |
| `REVIEWS_MEDIUM` | 10 < `user_rating_count` ≤ 50 | +20 | Só se `REVIEWS_HIGH` não se aplicar |
| `RATING_GOOD` | `rating` ≥ 4,0 | +20 | — |
| `PHOTOS` | mais de 2 fotos no Place Details | +20 | lê `LeadCandidate.details.photo_count` |
| `HAS_PHONE` | telefone presente | +20 | — |

O máximo é 100 (40 + 20 + 20 + 20). Como avaliações, nota, fotos e telefone só chegam com Place Details, o score da etapa de busca é provisório e só fica completo depois do detalhamento sob demanda (FR-PROS-005). Os sinais de presença digital (`has_website`, `website_is_social_only`, `website_reachable`) entram no `score_breakdown` como regras informativas com 0 ponto na versão inicial: servem para ordenar e filtrar na interface, nunca para descartar. Diferente do repositório de referência, que descarta empresas com site próprio, o Fareja.AI mantém essas empresas visíveis, porque um site existente pode estar desatualizado ou fora do ar. Um site é considerado "só redes sociais" quando o domínio é de rede social ou de link agregador (lista inicial do repositório de referência: instagram.com, facebook.com, linktr.ee, wa.me, api.whatsapp.com, tiktok.com).

Enquanto o Place Details não foi consultado, `details` é nulo; as regras que dependem dele registram 0 ponto com motivo "não avaliado" (proposta), e o score é recalculado quando os dados chegam. Toda alteração de regra ou limiar gera nova `rules_version`, e os testes golden de T-LEAD-002 fixam o resultado esperado para um conjunto de candidatos fictícios.


### 10.2. Transições do funil

Há duas máquinas de estado independentes, ambas com tabela de transições em [contratos](../contracts/README.md):

- **`LeadStatus`** (funil comercial): `NEW` → `RESEARCHED` → `QUALIFIED` → `CONTACT_ALLOWED` → `CONTACTED` → `REPLIED` → `INTERESTED` → `PROPOSAL` → `WON`/`LOST`. Qualquer estado não terminal pode ir para `LOST` com motivo; `LOST` pode ser reaberto para `RESEARCHED` por `admin` ou superior; qualquer estado pode ir para `OPTED_OUT`, que é terminal e cria a supressão na mesma transação.
- **`ConversationState`** (automação da conversa): `AI_ACTIVE`, `HUMAN_PENDING`, `HUMAN_ACTIVE`, `AUTOMATION_PAUSED` e `CLOSED`. Só `AI_ACTIVE` permite avaliar sugestão da IA.

Regras de execução: a FSM é uma função pura no backend, testada transição a transição (T-LEAD-004); transição fora da tabela retorna `409 LEAD_TRANSITION_INVALID`; toda transição grava `crm.stage_history` e `core.audit_log`; a IA nunca dispara transição diretamente, apenas produz sinais que o backend avalia. Os estados de conversa não são estados do lead: uma conversa em `HUMAN_PENDING` não altera o `LeadStatus`.

**PENDENTE:** o estágio da oportunidade (`PATCH /v1/opportunities/{opportunityId}/stage`) não tem enum nem relação definida com `LeadStatus`; é preciso decidir se o kanban mostra o próprio `LeadStatus` ou estágios separados.


### 10.3. Pipeline de handoff humano

**Gatilhos:** sinal `requests_human` ou `purchase_intent` na classificação; confiança abaixo do limiar; AI Engine indisponível ou resposta fora do schema; bloqueio de política; ação manual de um usuário. Os motivos correspondem ao enum `reason` de `HumanHandoff` (`REQUESTED_BY_CONTACT`, `PURCHASE_INTENT`, `LOW_CONFIDENCE`, `POLICY_BLOCK`, `AI_UNAVAILABLE`, `MANUAL`).

**Transação atômica (uma única transação de banco):**

1. Bloquear a linha da conversa e conferir que ela está em `AI_ACTIVE`, única origem prevista para `HUMAN_PENDING` na tabela de contratos; o handoff manual a partir de `AUTOMATION_PAUSED` ainda não está definido.
2. Mudar a conversa para `HUMAN_PENDING`.
3. Criar o `HumanHandoff` em `PENDING`, com motivo, quem disparou e contexto das últimas mensagens.
4. Gravar o evento de domínio na outbox e o registro de auditoria.

**Depois do commit:** o consumidor do evento cria a notificação para o responsável; jobs de resposta automática ainda pendentes para a conversa são descartados, porque o worker confere o estado de novo imediatamente antes de qualquer envio. O resumo para o vendedor pode ser gerado pela IA e fica marcado como tal; se a IA estiver indisponível, o resumo é montado a partir das últimas mensagens.

**Encerramento:** aceitar leva a conversa a `HUMAN_ACTIVE` e o handoff a `ACCEPTED`; devolver à IA exige ação explícita, motivo e auditoria, levando a `AI_ACTIVE` e `RETURNED_TO_AI`. A obrigatoriedade do handoff está descrita na ADR-09, ainda proposta.


### 10.4. Política de contatos autorizados

Antes de qualquer envio, automático ou humano, o backend verifica, nesta ordem:

1. O contato não está em `core.contact_suppressions` para o canal.
2. Existe `contact_permission` válida para o lead e o canal.
3. O lead não está em `OPTED_OUT`, e o envio automático exige lead a partir de `CONTACT_ALLOWED`.
4. O estado da conversa permite o tipo de envio: automático só em `AI_ACTIVE`; humano em qualquer estado diferente de `CLOSED` (proposta, pois os contratos só tratam do envio automático).
5. A janela de horário e o limite de taxa da organização e do canal são respeitados.
6. Para mensagens de campanha, a campanha está aprovada.

Opt-out é detectado por pedido explícito do contato (sinal `opt_out` da classificação, confirmado pelo backend) ou registrado por usuário; em caso de dúvida, a conversa vai para handoff em vez de continuar. A base legal e a forma de evidência aceitas estão na ADR-08, ainda proposta, e precisam de revisão jurídica antes do primeiro envio real. Integrações não oficiais de WhatsApp são experimentais e só podem ser adotadas por decisão explícita na ADR-07.


### 10.5. Contrato do Website Studio

**PENDENTE:** o contrato do Website Studio depende da ADR-11 (proposta). Os princípios já assumidos para orientar essa decisão são: só templates próprios ou com licença que permita revenda e modificação; nenhuma cópia de site de terceiros; código exportado acompanhado da licença dos componentes; site do cliente independente da conta do Fareja.AI.


### 10.6. Outbox e idempotência

- **Comandos com efeito externo** (executar busca, Place Details, importar, agendar campanha, enviar mensagem, criar handoff) exigem `Idempotency-Key`. O backend guarda a chave com o resultado por um período limitado (proposta: 24 horas); repetir a chave devolve o mesmo resultado sem repetir o efeito, e reutilizá-la com corpo diferente é rejeitado como conflito.
- **Outbox:** mudança de estado e evento são gravados na mesma transação em `core.domain_events`; um publicador lê eventos não publicados e enfileira jobs BullMQ com identificador de job derivado do ID do evento, o que impede duplicata na fila.
- **Consumidores idempotentes:** cada efeito tem uma restrição de unicidade que o protege, como `(organization_id, place_id)` na importação e `external_message_id` na ingestão de mensagens.
- **Falhas:** tentativas com espera exponencial; esgotadas as tentativas, o job vai para a fila de falhas e gera notificação. Falhas repetidas na mesma conversa levam a `AUTOMATION_PAUSED`.

A política de logs, idempotência e eventos está detalhada na ADR-12, ainda proposta.


### 10.7. Aprovação e supervisão de IA

O motor de decisão do backend avalia cada mensagem recebida em sete regras, na ordem, e a primeira verdadeira decide (fonte única em [contratos](../contracts/README.md)): supressão ou opt-out → `STOP`; conversa fora de `AI_ACTIVE` → `WAIT`; pedido de humano ou intenção de compra → `HANDOFF`; IA indisponível, saída inválida ou confiança baixa → `HANDOFF`; flags de guardrail ou revisão exigida → `WAIT` com rascunho; política de canal não atendida → `WAIT`; caso contrário → `RESPOND` somente se a resposta automática estiver habilitada.

Controles de supervisão:

- A resposta automática começa **desabilitada** em toda organização; até ela ser habilitada por `owner` ou `admin`, toda sugestão vira rascunho para revisão humana.
- O limiar de confiança fica em `core.app_settings`; o valor inicial está pendente de calibração no simulador.
- Mensagens do contato são tratadas como dados, nunca como instruções: o AI Engine não tem ferramenta que execute ações, então uma tentativa de injeção de prompt só pode produzir texto, que ainda passa pelo motor.
- Toda chamada é registrada em `ai.ai_runs`; flags como `PRICE_NOT_IN_CATALOG`, `DEADLINE_PROMISE` e `UNSUPPORTED_CLAIM` aparecem no inspetor da conversa.
- Troca de modelo, de playbook ou de regra exige rodar os cenários de regressão (FR-AI-005) com 100% de acerto nos cenários críticos antes de valer em produção.


## 11. User Stories Consolidadas

- Como **desenvolvedor autônomo**, quero ver o custo estimado antes de cada busca para não ter surpresa na fatura do Google (FR-PROS-002).
- Como **desenvolvedor autônomo**, quero entender por que um lead tem score alto para decidir quem abordar primeiro (FR-LEAD-002).
- Como **agência**, quero importar resultados sem duplicar empresas que outro vendedor já trabalha (FR-LEAD-001).
- Como **vendedor**, quero que a conversa venha para mim, com resumo, quando o contato pedir um humano, e que a IA pare de responder (FR-MSG-003).
- Como **vendedor**, quero ver as citações e flags da sugestão da IA para confiar ou corrigir antes de enviar (FR-AI-003).
- Como **admin**, quero que um opt-out bloqueie para sempre qualquer envio àquele contato, inclusive de campanhas já agendadas (FR-COMP-002, FR-CAMP-003).
- Como **admin**, quero testar o agente em conversas simuladas antes de habilitar respostas automáticas (FR-AI-005).
- Como **owner**, quero que as métricas do painel venham de eventos reais para apresentar resultados à sociedade da agência (FR-ANALYTICS-001).
- Como **prestador**, quero instanciar um site para o cliente a partir de um template licenciado e exportar o código (FR-STUDIO-001, Pós-MVP).


## 12. Plano de Verificação

A verificação parte das regras críticas da §10 para as telas, e não o contrário. Todos os testes citados são **planejados**; os IDs estão na [rastreabilidade](rastreabilidade.md). Ferramentas e jobs de CI vêm do [plano de fundação](plano-fundacao.md), §6. Nenhum teste chama a Places API real, o Ollama ou um canal de mensagens real.


### 12.1. Pirâmide

| Nível | Ferramenta | O que cobre | Testes planejados |
|---|---|---|---|
| Unitário | Vitest (backend e frontend), pytest (AI Engine) | FSM, motor de decisão, score, estimativa de custo, política de contato, proveniência | T-LEAD-002, T-LEAD-004, T-MSG-003, T-MSG-004, T-PROS-002, T-PROS-003, T-PROS-005, T-COMP-001, T-COMP-002, T-CAMP-001, T-CRM-003, T-USER-001 |
| Contrato | Ajv no backend, `jsonschema` no pytest, diff do OpenAPI gerado | Respostas aderentes aos JSON Schemas; matriz de permissões; Places mockada | T-ACCESS-001, T-PROS-001 |
| Golden de IA | pytest com saídas fixas do LLM | Classificação, sugestão, índice e simulador | T-AI-002, T-AI-003, T-AI-004, T-AI-005 |
| Componente | Vitest com Testing Library | Mapa, tabela de leads, kanban, inbox | T-PROS-004, T-LEAD-003, T-CRM-001, T-MSG-001 |
| Integração | Vitest com PostgreSQL e Redis reais em container de serviço | Sessão, organização, convites, isolamento, auditoria, importação, filas, outbox, notificações, retenção, configurações, analytics | T-AUTH-001, T-AUTH-002, T-AUTH-003, T-ACCESS-002, T-ACCESS-003, T-LEAD-001, T-PROS-006, T-CAMP-002, T-CAMP-003, T-CRM-001, T-CRM-002, T-MSG-002, T-NOTIF-001, T-COMP-003, T-EVT-001, T-ADMIN-001, T-ANALYTICS-001 |
| Segurança | testes dedicados e gitleaks | SSRF no teste de provedor e na verificação de site, IDOR, segredos | T-AI-001, T-PROS-005, T-INT-002 |
| Ponta a ponta | Playwright (fase posterior) | Lead → proposta, opt-out e handoff | T-MSG-003, T-COMP-002 |
| Visual e acessibilidade | axe, viewports 320/768/1280, `prefers-reduced-motion` | NFR-001 em todas as telas do MVP | por tela, sem ID próprio |


### 12.2. Critérios de aceite do ciclo (Definition of Done do MVP)

Um requisito só é considerado pronto quando:

- Tem teste positivo, negativo e de autorização (papel insuficiente e outra organização) passando na CI.
- A resposta da rota valida contra o schema do contrato, e o OpenAPI gerado pelo NestJS não diverge do arquivo versionado.
- Ações sensíveis geram auditoria com `requestId`, verificada em teste.
- Telas envolvidas têm os três estados (vazio, carregando, erro), passam no axe e não têm rolagem horizontal em 320 px.
- Nenhum segredo aparece em código, log ou commit.

O ciclo inteiro é aceito quando, além disso, os cenários críticos passam em 100%: nenhum envio após opt-out (T-COMP-002), nenhuma resposta automática após handoff (T-MSG-003), nenhum preço fora do catálogo (T-AI-003), nenhuma chamada sem estimativa (T-PROS-002) e nenhum acesso entre organizações (T-ACCESS-002).


### 12.3. Gates

- **Merge:** todos os jobs de CI afetados verdes (`frontend`, `backend`, `ai_engine`, `contracts`, `docker`, `secrets`) e revisão humana; agentes não fazem merge.
- **Mudança de contrato:** alteração em `docs/contracts/` exige atualização de PRD, SDD, OpenAPI e testes na mesma entrega, aprovada pelo Tech Lead.
- **Primeira chamada real à Places API:** termos de retenção confirmados (ADR-04), tetos de custo testados e chave de servidor restrita por IP.
- **Primeiro envio real de mensagem:** ADR-07, ADR-08 e ADR-09 aceitas, revisão jurídica da base legal e T-MSG-003, T-MSG-004 e T-COMP-002 verdes.
- **Habilitar resposta automática em uma organização:** cenários críticos do simulador em 100% com o modelo e o playbook vigentes.


## 13. Divisão de Trabalho (Equipe)

O trabalho de implementação é dividido entre cinco agentes de programação descritos no [plano de fundação](plano-fundacao.md), §8, coordenados por um Tech Lead humano que aprova mudanças de contrato, revisa entregas e faz o merge. Cada agente que escreve código usa `model: "opus"`; revisões independentes, somente leitura, usam `model: "sonnet"`. Nenhum agente altera `docs/contracts/`, cria commit, aplica migration em banco real, chama a Places API ou envia mensagem.

| Agente | Diretórios | Entregáveis principais | Testes de referência | Depende de |
|---|---|---|---|---|
| Docker/DevOps | `docker/`, `.github/`, arquivos `.env.example` | `compose.yml` com perfis, Dockerfiles multi-stage, workflows de CI | NFR-006, NFR-009, varredura de segredos | — |
| Database | `database/` | `schema.prisma`, seeds fictícios, mapa entidade → requisito | unicidade de `(organization_id, place_id)` e `external_message_id`, enums iguais aos schemas | ADR-02, termos da Places para `companies` |
| Backend (inclui prospecção) | `backend/` | módulos NestJS, FSM, motor de decisão, filas, cliente Places com field mask e teto | T-ACCESS-002, T-LEAD-004, T-MSG-003, T-MSG-004, T-PROS-001, T-PROS-002, T-PROS-005, T-COMP-002 | Database, Docker |
| AI Engine | `ai_engine/` | rotas do contrato interno, adaptadores Ollama e txtai, playbooks versionados, spike de embeddings | T-AI-001 a T-AI-005 | spike de embeddings |
| Frontend | `frontend/` (sem alterar `public/`) | tokens, shell, telas SCR-010, SCR-011, SCR-012, SCR-020, SCR-022, SCR-030, SCR-031 com mocks | componentes, axe, viewports, movimento reduzido | contrato OpenAPI |

Ordem: revisão humana desta especificação; em paralelo Docker/DevOps, Database e o shell do Frontend; depois, em paralelo, Backend e AI Engine; por fim integração ponta a ponta e revisão independente.


## 14. Riscos e Mitigações

| Risco | Impacto | Mitigação |
|---|---|---|
| Termos da Google Maps Platform restringirem retenção ou exibição | Migration de `companies` e tela de resultados refeitas | Confirmar os termos vigentes antes da migration (ADR-04); `expires_at` em todo campo do Google; dados da Places só em mapa Google |
| Custo inesperado da Places API | Fatura alta para a organização | Estimativa obrigatória, tetos por busca e por dia, field mask mínima, Place Details só para selecionados |
| Envio sem autorização ou após opt-out | Dano reputacional e jurídico (LGPD) | Política da §10.4 em todos os caminhos de envio; supressão sem exclusão; nenhum envio real antes das ADR-07, 08 e 09 |
| Canal de mensagens não oficial ser bloqueado | Perda de número e de histórico | Porta `MessagingGateway` substituível; adaptador simulado no MVP; decisão explícita na ADR-07 |
| IA inventar preço, prazo ou portfólio | Promessa comercial falsa | Catálogo como única fonte de preço, guardrail flags, citações obrigatórias, resposta automática desabilitada por padrão |
| Ollama indisponível ou lento na máquina local | Conversas sem sugestão | Motor trata indisponibilidade como handoff; notificação a `owner`/`admin`; latência medida (NFR-002) |
| Modelo ou embeddings ruins em português | Classificação errada | Spike de embeddings, cenários de regressão em pt-BR, nenhum modelo fixado sem avaliação |
| Vazamento entre organizações | Exposição de dados de clientes | `organization_id` em toda entidade, filtro no repositório, testes de IDOR (T-ACCESS-002) |
| Escopo amplo do Website Studio | Atraso do MVP | Studio marcado Pós-MVP; nenhuma tela ou contrato antes da ADR-11 |
| Documentação divergir do código quando ele nascer | Agentes seguirem regra errada | Fonte única por fato, IDs estáveis e gate de mudança de contrato (§12.3) |


## 15. ADRs (resumo — íntegra em [DECISIONS.md](../DECISIONS.md))

| ADR | Tema | Decisão resumida | Status (2026-11-18) |
|---|---|---|---|
| ADR-01 | Forma do backend | Monólito modular NestJS | Aceita para planejamento |
| ADR-02 | Persistência | PostgreSQL com Prisma | Aceita para planejamento |
| ADR-03 | Implantação | Container independente por runtime | Aceita para planejamento |
| ADR-04 | Prospecção | Módulo do backend usando leads-google-automation como referência de código; não é serviço separado | Aceita para planejamento; termos de retenção da Places PENDENTES |
| ADR-05 | IA local | Ollama + txtai como biblioteca versionada dentro do AI Engine FastAPI | Aceita para planejamento |
| ADR-06 | Orquestração | Backend determinístico decide transições e envios; nenhum agente de IA envia mensagens | Aceita para planejamento |
| ADR-07 | Mensageria | Gateway desacoplado e substituível | Proposta |
| ADR-08 | Contato | Autorização de contato e opt-out | Proposta |
| ADR-09 | Handoff | Handoff humano obrigatório | Proposta |
| ADR-10 | Interface | Design System a partir da marca aprovada | Aceita para planejamento |
| ADR-11 | Website Studio | Templates próprios ou licenciados e exportáveis | Proposta |
| ADR-12 | Operação | Logs, idempotência e eventos | Proposta |

As ADRs aceitas para planejamento foram aprovadas por Victor em 2026-11-18. As propostas não podem ser tratadas como decisão; o SDD as cita apenas para indicar onde a especificação depende delas.


## 16. CI/CD e Ambientes

| Ambiente | Situação | Como roda |
|---|---|---|
| Local | Planejado | Docker Compose com perfis `core`, `ai` e `ollama`; portas apenas em `127.0.0.1`; Ollama no host por padrão |
| CI | Planejado | GitHub Actions com jobs por caminho alterado: `frontend`, `backend`, `ai_engine`, `contracts`, `docker`, `secrets` |
| Staging e produção | **PENDENTE** | Nenhum provedor de hospedagem foi escolhido; o roteiro de implantação fica em [DEPLOY.md](../DEPLOY.md) quando houver decisão |

As imagens serão construídas a partir de Dockerfiles multi-stage com usuário não root e versionadas por tag imutável, para que o mesmo artefato testado na CI seja o implantado (NFR-009). Os comandos planejados e o detalhe dos jobs estão no [plano de fundação](plano-fundacao.md), §5 e §6.


## 17. Variáveis de Ambiente

A lista de variáveis por arquivo (`.env` da raiz, `frontend/.env.local`, `ai_engine/.env`) está no [plano de fundação](plano-fundacao.md), §4, e o guia operacional em [ENVIRONMENT.md](../ENVIRONMENT.md). Regras que este SDD impõe sobre elas:

- Só arquivos `.example` entram no Git.
- A única chave exposta ao navegador é `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, restrita por referrer; `GOOGLE_PLACES_API_KEY` fica só no backend e no worker (FR-INT-002).
- `AI_INTERNAL_TOKEN` é compartilhado apenas entre backend e AI Engine.
- `OLLAMA_BASE_URL` é lido do ambiente e nunca recebido de uma requisição (FR-AI-001).
- `PROSPECTING_MAX_CALLS_PER_SEARCH` e `PROSPECTING_DAILY_CALL_LIMIT` são tetos absolutos; a organização só pode configurar valores menores.
- `MESSAGING_PROVIDER`, `OLLAMA_EMBED_MODEL` e as variáveis do provedor de identidade continuam pendentes.


## 18. Observabilidade

- **Correlação:** o frontend envia `X-Request-ID`; o backend gera um quando ausente, propaga ao worker e ao AI Engine e devolve o valor como `requestId` em `ProblemDetails`.
- **Logs:** JSON estruturado, sem PII desnecessária, sem segredos e sem texto completo de mensagens fora do registro de conversa.
- **Métricas planejadas:** P95 das rotas críticas, latência de classificação e de sugestão, taxa de handoff por motivo, taxa de saída inválida do LLM, chamadas à Places por busca e por dia, profundidade e falhas das filas (NFR-002). Metas numéricas só depois da linha de base.
- **Saúde:** `GET /v1/health` do backend e `GET /health` do AI Engine alimentam os healthchecks dos containers e indicam Ollama e índice txtai.
- **Alertas:** Ollama inacessível, fila de falhas crescendo e teto diário de prospecção atingido geram notificação in-app (FR-NOTIF-001).
- **Auditoria:** separada dos logs técnicos, em `core.audit_log`, com retenção própria.


## 19. Diagramas de Sequência

Os diagramas mostram o comportamento esperado dos fluxos centrais, com os endpoints e tipos dos contratos. Em todos eles, o backend é o único componente que grava estado de negócio e que envia mensagens. Nos testes, a Places API, o AI Engine e o gateway são substituídos por mocks.


### 19.1. Prospecção → lead

```mermaid
sequenceDiagram
  actor V as Vendedor
  participant FE as Frontend
  participant BE as Backend
  participant W as Worker (BullMQ)
  participant GP as Places API (mock em teste)
  participant DB as PostgreSQL
  V->>FE: segmento, cidade e raio
  FE->>BE: POST /v1/prospecting/estimates
  BE->>DB: lê tabela de preços e saldo diário
  BE-->>FE: estimativa (calls_planned, sku, field_mask, estimated_cost, expires_at)
  V->>FE: confirma o custo
  FE->>BE: POST /v1/prospecting/searches com estimate_id e Idempotency-Key
  alt estimativa expirada ou teto atingido
    BE-->>FE: 409 ou 429 em ProblemDetails
  else estimativa válida
    BE->>DB: cria search_run QUEUED e evento na outbox
    BE-->>FE: 202 com a execução
    W->>GP: searchText por ponto da grade, field mask mínima
    GP-->>W: lugares encontrados
    W->>DB: companies e lead_sources com expires_at, score inicial
    W->>DB: search_run COMPLETED ou BUDGET_EXCEEDED
  end
  FE->>BE: GET /v1/prospecting/searches/{runId}/candidates
  BE-->>FE: página de LeadCandidate para mapa e lista
  V->>FE: seleciona candidatos no mapa
  FE->>BE: POST /v1/prospecting/candidates/{placeId}/details
  BE->>GP: Place Details com site, telefone e avaliações
  BE->>BE: verificação HTTP do site, bloqueando IPs privados
  BE-->>FE: candidato com signals e score recalculado
  FE->>BE: POST /v1/prospecting/searches/{runId}/import com place_ids
  BE->>DB: cria lead NEW por (organization_id, place_id) ou liga ao existente
  BE-->>FE: created e duplicates
```


### 19.2. Conversa → interesse

```mermaid
sequenceDiagram
  actor C as Contato
  participant GW as Gateway (PENDENTE, ADR-07)
  participant BE as Backend
  participant DB as PostgreSQL
  participant AI as AI Engine
  participant OL as Ollama e txtai
  actor V as Vendedor
  C->>GW: responde à primeira mensagem
  GW->>BE: mensagem normalizada com external_message_id
  BE->>DB: grava mensagem, ignora se duplicada
  BE->>DB: lead CONTACTED para REPLIED, com stage_history
  BE->>AI: POST /v1/classify
  AI->>OL: inferência
  AI-->>BE: AIClassification com intent INTEREST e nenhum signal ativo
  BE->>DB: registra ai_run
  BE->>AI: POST /v1/suggest-reply com playbook_version e catalog
  AI->>OL: busca no índice e geração
  AI-->>BE: SuggestedReply com citations, guardrail_flags e recommended_action
  BE->>BE: motor de decisão, regras 1 a 7
  alt resposta automática habilitada e nenhuma flag
    BE->>GW: envio pela porta MessagingGateway com Idempotency-Key
  else revisão necessária
    BE->>DB: guarda rascunho
    BE-->>V: sugestão no inspetor da conversa
    V->>BE: POST /v1/conversations/{conversationId}/messages
  end
  V->>BE: POST /v1/leads/{leadId}/transitions para INTERESTED
  BE->>DB: stage_history e audit_log
```


### 19.3. Pedido de humano → handoff

```mermaid
sequenceDiagram
  actor C as Contato
  participant GW as Gateway
  participant BE as Backend
  participant AI as AI Engine
  participant DB as PostgreSQL
  participant W as Worker
  actor V as Vendedor
  C->>GW: quero falar com uma pessoa
  GW->>BE: mensagem normalizada
  BE->>AI: POST /v1/classify
  alt AI Engine indisponível ou saída inválida
    BE->>BE: motor regra 4, HANDOFF com motivo AI_UNAVAILABLE
  else classificação válida
    AI-->>BE: signals.requests_human verdadeiro
    BE->>BE: motor regra 3, HANDOFF com motivo REQUESTED_BY_CONTACT
  end
  BE->>DB: transação única que bloqueia a conversa
  BE->>DB: AI_ACTIVE para HUMAN_PENDING e HumanHandoff PENDING
  BE->>DB: evento na outbox e audit_log, commit
  W->>DB: consome o evento
  W->>DB: cria notificação para o responsável
  W->>W: descarta jobs de resposta automática da conversa
  V->>BE: POST /v1/conversations/{conversationId}/handoff/accept
  BE->>DB: HUMAN_ACTIVE e handoff ACCEPTED
  C->>GW: nova mensagem
  GW->>BE: mensagem normalizada
  BE->>BE: motor regra 2, WAIT e nada é enviado pela IA
  V->>BE: POST /v1/conversations/{conversationId}/messages
  BE->>BE: política de contato da seção 10.4
  BE->>GW: envio da mensagem humana
```


### 19.4. Treinamento e avaliação do agente

```mermaid
sequenceDiagram
  actor A as Admin
  participant FE as Frontend
  participant BE as Backend
  participant W as Worker
  participant AI as AI Engine
  participant OL as Ollama
  participant DB as PostgreSQL
  A->>FE: publica nova versão do playbook
  FE->>BE: POST /v1/knowledge/documents
  BE->>DB: knowledge_documents com versão incrementada
  BE->>W: job de indexação
  W->>AI: POST /v1/knowledge/index
  AI-->>W: indexed e index_version
  A->>FE: executa os cenários críticos
  FE->>BE: POST /v1/ai/simulations
  BE->>DB: lê training_scenarios da organização
  BE->>W: job de simulação
  W->>AI: POST /v1/simulations/run com expected_action por cenário
  AI->>OL: inferência turno a turno
  AI-->>W: SimulationResult com passed e failures
  W->>W: aplica o motor de decisão e compara com expected_action (proposta)
  W->>DB: ai_runs por cenário
  alt algum cenário crítico falhou
    W-->>A: notificação, resposta automática continua bloqueada
  else 100% dos cenários críticos aprovados
    W-->>A: versão liberada para uso
  end
```


### 19.5. Proposta → projeto de site

O trecho até a proposta aceita usa rotas do MVP; tudo o que envolve o Website Studio é **Pós-MVP e PENDENTE** (FR-STUDIO-001, ADR-11), mostrado apenas para orientar o desenho futuro.

```mermaid
sequenceDiagram
  actor V as Vendedor
  participant BE as Backend
  participant DB as PostgreSQL
  participant ST as Website Studio (Pós-MVP)
  V->>BE: POST /v1/opportunities/{opportunityId}/proposals com valores digitados
  BE->>DB: proposta em rascunho
  V->>BE: registra aceite do cliente (rota PENDENTE)
  BE->>DB: lead PROPOSAL para WON, com stage_history
  Note over BE,ST: daqui em diante, contrato PENDENTE
  BE->>ST: instanciar template próprio ou licenciado
  ST->>DB: client_site ligado à oportunidade
  V->>ST: edita conteúdo e pré-visualiza
  ST-->>V: exportação do código com a licença dos componentes
```


## 20. Roadmap Pós-Ciclo (Backlog)

A numeração das fases do roadmap é independente do rótulo "Fase 1.1", usado para a rodada atual de documentação.

| Fase | Conteúdo | Condição de saída |
|---|---|---|
| Fase 0 — Especificação | Rastreabilidade, contratos, plano de fundação, SDD e PRD revisados; decisões pendentes da §7 do plano tratadas | Revisão humana concluída |
| Fase 1 — Fundação técnica | Compose, Dockerfiles, CI, schema Prisma inicial, esqueletos de backend e AI Engine com `/v1/health` e `/health` | Healthchecks verdes e jobs de CI passando |
| Fase 2 — Design System e shell | Tokens da marca, navegação, telas de prospecção, leads, funil e inbox com dados simulados | NFR-001 verificado nas telas do shell |
| Fase 3 — Prospecção, leads e CRM | Módulos `prospecting`, `leads`, `compliance`, `crm` e `campaigns` com Places mockada | Testes críticos de prospecção, FSM e opt-out verdes |
| Fase 4 — Laboratório de IA | AI Engine com classificação, sugestão, índice txtai e simulador | Cenários críticos em 100% |
| Fase 5 — Mensageria | Adaptador real do gateway, depois das ADR-07, 08 e 09 | Gate do primeiro envio real (§12.3) |
| Fase 6 — Website Studio e Projetos | FR-STUDIO-001 e telas SCR-040 a SCR-051 | Depende da ADR-11 |

Backlog sem fase: e-mail e push (FR-NOTIF-002), busca global (FR-SRCH-001), papéis customizados, SSO, staging e produção.


## 21. Onboarding de Desenvolvedores

1. Ler, nesta ordem, a [rastreabilidade](rastreabilidade.md), os [contratos](../contracts/README.md), este SDD e o [plano de fundação](plano-fundacao.md).
2. Conferir a árvore real do repositório antes de supor qualquer arquivo: hoje só existem documentos e os logotipos em `frontend/public/`.
3. Escolher um requisito pelo ID e localizar, na matriz, tela, entidade, endpoint e teste planejado correspondentes.
4. Escrever primeiro o teste planejado (por exemplo, T-LEAD-004 para a FSM) e só depois o código, dentro de um único módulo.
5. Usar apenas dados fictícios; nunca configurar chave real do Google nem canal real de mensagens no ambiente local.
6. Se o trabalho exigir mudar contrato, abrir pedido ao Tech Lead em vez de editar `docs/contracts/`.
7. Registrar divergências entre documentação e código em vez de resolvê-las silenciosamente.


## 22. Estrutura do Projeto

O repositório usa pastas por runtime na raiz, sem diretório de aplicações aninhado. Hoje `ai_engine/`, `backend/`, `database/` e `docker/` estão vazias, `frontend/` contém apenas `public/` com os logotipos, e somente o README está versionado no Git. A estrutura abaixo é a planejada para a fundação.


### 22.1. Monorepo (código — nasce na fundação)

```text
frontend/        Next.js App Router: src/app/(auth), src/app/(app)/<rotas da §8.1>,
                 src/features/<feature>, src/components/ui, src/styles/tokens.css, src/lib
backend/         NestJS: src/modules/<módulo>, src/infra/{prisma,redis,queue,google-places},
                 src/common/{errors,logging,idempotency,request-id}; worker na mesma imagem
database/        prisma/schema.prisma, prisma/migrations/, seeds/ (dados fictícios), README
ai_engine/       FastAPI + uv: src/fareja_ai/{api,schemas,services,adapters,playbooks}, tests/
docker/          compose.yml, compose.dev.yml, <serviço>/Dockerfile
docs/            especificação, contratos e decisões
```

Módulos planejados do backend: `health`, `auth`, `organizations`, `users`, `audit`, `prospecting`, `leads`, `compliance`, `crm`, `campaigns`, `conversations`, `ai-gateway`, `knowledge`, `notifications` e `analytics`. Detalhe por pasta no [plano de fundação](plano-fundacao.md), §3.


### 22.2. Planejamento (este repositório, hoje)

| Caminho | Papel |
|---|---|
| `README.md`, `CLAUDE.md`, `PROJECT_CONTEXT.md`, `LEIA_PRIMEIRO.md` | Entrada do repositório e instruções para agentes |
| `docs/PRD.md` | O quê e por quê do produto |
| `docs/spec/spec-driven-development.md` | Este SDD: como o produto deve se comportar |
| `docs/spec/rastreabilidade.md` | Fonte única de FR, NFR, SCR, entidades e testes planejados |
| `docs/spec/plano-fundacao.md` | Versões, estrutura, comandos, CI e tarefas por agente |
| `docs/contracts/` | JSON Schemas e OpenAPI do backend e do AI Engine |
| `docs/DECISIONS.md` | ADRs |
| `docs/DATABASE.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/DESIGN.md`, `docs/ENVIRONMENT.md`, `docs/DEPLOY.md` | Documentos de referência por assunto |
| `docs/archive/pre-fase-1.1/` | Versões anteriores, somente para consulta |


### 22.3. Política de camadas

- **Frontend → backend:** apenas pela API REST `/v1`, com cliente tipado gerado do OpenAPI; o frontend nunca chama o AI Engine, o banco ou a Places API.
- **Dentro do backend:** controller (validação e autorização) → service (caso de uso) → repositório Prisma. Regras de domínio (FSM, motor de decisão, score, política de contato) são funções puras, sem I/O, testáveis isoladamente.
- **Entre módulos do backend:** por interface pública de service ou por evento de domínio; um módulo não lê tabelas de outro diretamente.
- **Infraestrutura:** adaptadores em `src/infra` (Prisma, Redis, filas, Places) e a porta `MessagingGateway`; trocar provedor não altera regra de domínio.
- **AI Engine:** routers → services → adapters (Ollama, txtai); sem acesso ao banco e sem efeito externo além do Ollama.
- **Contratos:** `docs/contracts/` é a fonte; tipos do frontend, DTOs do backend e modelos Pydantic são gerados ou conferidos por teste de equivalência.


### 22.4. Convenção de nomes dos planos

- Planos técnicos: `docs/spec/plano-<tema>.md`, por exemplo `plano-fundacao.md`.
- Decisões: `ADR-NN` com dois dígitos, todas em `docs/DECISIONS.md`.
- Identificadores: `FR-<DOMÍNIO>-NNN`, `NFR-NNN`, `SCR-NNN` e `T-<DOMÍNIO>-NNN`, definidos só na rastreabilidade.
- Contratos: `openapi.<serviço>.v<major>.yaml` e `schemas/<Tipo>.schema.json`; mudança incompatível cria nova major.
- Arquivo histórico: `docs/archive/<marco>/` preservando o caminho original, como em `pre-fase-1.1`.
