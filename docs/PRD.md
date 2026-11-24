# PRD — Fareja.AI

> Documento de requisitos do produto: o **quê** a Fareja.AI entrega. Os requisitos são definidos uma única vez na [matriz de rastreabilidade](spec/rastreabilidade.md), com telas, entidades, endpoints, testes e critério de aceite; aqui aparecem só identificador, título e prioridade. **Status:** proposta v1 (Fase 1.1, 2026-11-18); nada está implementado.

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/docs/PRD.md](archive/pre-fase-1.1/docs/PRD.md).

---

## Visão

A Fareja.AI é uma plataforma B2B para quem vende serviços digitais a empresas locais. Ela encontra empresas por segmento, cidade e raio na Google Places API (New), qualifica cada uma com um score explicável, organiza o funil em um CRM, prepara campanhas com rascunhos gerados por IA local e revisados por pessoas, centraliza as conversas em uma inbox e transfere a negociação para um vendedor no momento certo. A IA (Ollama + txtai, na máquina da equipe) sugere; o backend decide e envia.

O fluxo que o MVP precisa provar é **busca → lead qualificado → contato permitido → conversa → handoff humano → proposta**. O Website Studio, que transforma clientes ganhos em sites a partir de templates licenciados, vem depois.

**Não é:** ferramenta de disparo em massa, robô que fecha vendas sozinho, nem copiador de sites de terceiros.

## Personas

| Perfil | Objetivo | Onde usa |
|---|---|---|
| Desenvolvedor independente | Encontrar clientes sem gastar o dia prospectando | Desktop para buscar e qualificar; celular para responder a handoffs |
| Agência pequena | Dividir carteira e segmentos entre a equipe com um funil comum | Desktop, com várias pessoas na mesma organização |
| Vendedor | Assumir conversas aquecidas e fechar propostas | Inbox e detalhe do lead |
| Administrador da organização | Manter catálogo, preços e políticas de contato; conferir as integrações configuradas por ambiente | Área de configurações |

### Atores e acesso (RBAC)

| Papel | Resumo do acesso |
|---|---|
| `owner` | Tudo, incluindo integrações e chaves |
| `admin` | Equipe, campanhas, configurações e reabertura de leads perdidos |
| `sales` | Leads, CRM, conversas e propostas |
| `viewer` | Somente leitura |

As permissões são aplicadas no backend e isoladas por organização (FR-ACCESS-001, FR-ACCESS-002); o frontend apenas esconde o que o papel não pode usar. A matriz detalhada fica no [SDD](spec/spec-driven-development.md), §2.2.

## Requisitos funcionais

46 requisitos, copiados da [matriz de rastreabilidade](spec/rastreabilidade.md). Prioridades: **Deve** (MVP), **Pode** (MVP se houver capacidade), **Pós-MVP**.

| ID | Requisito | Prioridade |
|---|---|---|
| FR-AUTH-001 | Login, sessão e logout com provedor de identidade a definir | Deve |
| FR-AUTH-002 | Criar organização no primeiro acesso; criador vira `owner` | Deve |
| FR-AUTH-003 | Convidar membro com papel | Deve |
| FR-USER-001 | Perfil comercial do usuário (nome, assinatura de mensagem) | Deve |
| FR-ACCESS-001 | RBAC `owner`/`admin`/`sales`/`viewer` aplicado no backend | Deve |
| FR-ACCESS-002 | Isolamento por organização em toda leitura e escrita | Deve |
| FR-ACCESS-003 | Auditoria de ações sensíveis (transições, handoff, supressão, chaves) | Deve |
| FR-PROS-001 | Buscar empresas por segmento, cidade e raio via Places API (New), em job | Deve |
| FR-PROS-002 | Estimar chamadas e custo antes de executar; tetos por busca e por organização/dia | Deve |
| FR-PROS-003 | Registrar proveniência: fonte, `place_id`, field mask, data e expiração | Deve |
| FR-PROS-004 | Resultados em mapa Google com marcadores, seleção, filtros e painel lateral | Deve |
| FR-PROS-005 | Presença digital sob demanda: Place Details dos selecionados + verificação HTTP própria do site | Deve |
| FR-PROS-006 | Buscas salvas e histórico de execuções | Pode |
| FR-PROS-007 | Fonte gratuita OpenStreetMap (dados abertos, sem custo) até haver faturamento na Google; mapa Leaflet com atribuição (decisão do Victor, 2026-11-18) | Deve |
| FR-LEAD-001 | Importar candidatos como leads, deduplicando por `place_id` na organização | Deve |
| FR-LEAD-002 | Score explicável com regras versionadas; ausência de site é sinal, não filtro | Deve |
| FR-LEAD-003 | Tabela de leads com tags, notas, filtros e ordenação | Deve |
| FR-LEAD-004 | Ciclo de vida `LeadStatus` com transições validadas e histórico | Deve |
| FR-LEAD-005 | Deduplicação global de empresas já prospectadas em qualquer nicho, cidade ou campanha | Deve |
| FR-CAMP-001 | Campanha só com leads `CONTACT_ALLOWED` e sem supressão | Deve |
| FR-CAMP-002 | Rascunhos por IA local com revisão humana obrigatória | Deve |
| FR-CAMP-003 | Agendamento com limite de taxa, janela de horário e histórico auditável | Deve |
| FR-CRM-001 | Funil kanban de oportunidades | Deve |
| FR-CRM-002 | Atividades e notas por oportunidade | Deve |
| FR-CRM-003 | Propostas com valores informados por humano | Deve |
| FR-MSG-001 | Inbox de conversas com estado | Deve |
| FR-MSG-002 | Ingestão idempotente de mensagens recebidas | Deve |
| FR-MSG-003 | Handoff humano atômico; IA não responde após handoff | Deve |
| FR-MSG-004 | Envio somente pelo backend após política (estado, autorização, supressão, aprovação) | Deve |
| FR-MSG-005 | Organizar a própria inbox: favoritas, arquivadas e apagar mensagem só para si | Deve |
| FR-NOTIF-001 | Notificação in-app de handoff, Ollama indisponível e falha de fila | Deve |
| FR-NOTIF-002 | Notificação por e-mail e push | Pós-MVP |
| FR-COMP-001 | Registrar permissão de contato com evidência e base legal | Deve |
| FR-COMP-002 | Opt-out permanente aplicado antes de qualquer envio | Deve |
| FR-COMP-003 | Retenção: expiração do conteúdo do Google e de dados pessoais | Deve |
| FR-AI-001 | Configurar Ollama por variável de ambiente e testar conexão | Deve |
| FR-AI-002 | Classificar intenção e objeções (`AIClassification`) | Deve |
| FR-AI-003 | Sugerir resposta com citações do playbook (`SuggestedReply`) | Deve |
| FR-AI-004 | Base de conhecimento e playbooks versionados indexados no txtai | Deve |
| FR-AI-005 | Simulador e avaliação de conversas com cenários de regressão | Deve |
| FR-STUDIO-001 | Instanciar template próprio/licenciado e exportar código | Pós-MVP |
| FR-STUDIO-002 | Associar oportunidade ganha a um template, criando o projeto do cliente (sem editor) | Deve |
| FR-ADMIN-001 | Configurações da organização: identidade comercial, catálogo de serviços e preços informados por humano, tabela de preços da Places | Deve |
| FR-ADMIN-003 | Tela Configurações: perfil (nome), empresa (site, nome comercial, apresentação e regiões no contexto do agente), catálogo comercial e WhatsApp | Deve |
| FR-INT-001 | Canal de mensagens via gateway substituível | Deve (interface) |
| FR-INT-002 | Chaves Google: servidor (Places, restrita por IP) e navegador (Maps JS, restrita por referrer) | Deve |
| FR-INT-003 | Conexão da sessão WhatsApp (Baileys) por QR Code ou código de pareamento, só pelo dono/admin, sem enviar mensagem | Deve |
| FR-EVT-001 | Outbox de eventos de domínio e jobs BullMQ idempotentes | Deve |
| FR-SRCH-001 | Busca global em leads, oportunidades e conversas | Pode |
| FR-ANALYTICS-001 | Painel com métricas derivadas de eventos reais | Deve |

## Requisitos não-funcionais

9 requisitos; a forma de verificação de cada um está na [matriz](spec/rastreabilidade.md).

| ID | Requisito |
|---|---|
| NFR-001 | Desktop, tablet e mobile sem overflow; WCAG 2.2 AA |
| NFR-002 | Desempenho e observabilidade: P95 de rotas críticas e latência de inferência medidos; metas após baseline |
| NFR-003 | Segurança: autenticação, isolamento por organização, auditoria |
| NFR-004 | Português do Brasil; i18n extensível |
| NFR-005 | LGPD: base legal, retenção, opt-out e proteção de credenciais |
| NFR-006 | Containers com healthcheck e dados persistentes |
| NFR-007 | IA governada: não decide envio, preço nem handoff |
| NFR-008 | Testes automatizados em CI: unit, contrato, integração |
| NFR-009 | Deploy reproduzível por imagem versionada |

Todos os NFR têm prioridade **Deve** (proposta registrada na matriz de rastreabilidade; confirmar na revisão humana da Fase 1.1).

## Fluxos principais

1. **Configurar:** o owner cria a organização, convida a equipe, cadastra catálogo de serviços e preços e testa a conexão com o Google e com o Ollama, ambos configurados por variável de ambiente.
2. **Buscar:** o usuário define segmento, cidade e raio; o sistema estima chamadas e custo, e só executa a busca em job depois da confirmação e dentro dos tetos.
3. **Revisar no mapa:** candidatos aparecem em mapa Google com filtros e painel lateral; para os selecionados, o sistema busca Place Details e verifica o site.
4. **Importar e qualificar:** candidatos viram leads sem duplicar `place_id`; o score explica cada ponto e trata ausência de site como sinal.
5. **Autorizar contato:** o lead só chega a `CONTACT_ALLOWED` com permissão registrada e sem supressão.
6. **Abordar:** campanhas geram rascunhos por IA, passam por aprovação humana e são agendadas com limite de taxa e janela de horário.
7. **Conversar:** mensagens recebidas são classificadas pela IA; o motor `AgentAction` do backend decide entre responder, esperar, transferir ou parar.
8. **Transferir e fechar:** pedido de humano ou intenção de compra cria o handoff; o vendedor assume, registra atividades e envia a proposta com valores informados por ele.

### Onboarding e configuração da empresa

Primeiro acesso leva ao login e à criação da organização, com o criador como `owner` (SCR-001). Em seguida, nas configurações (SCR-070 e SCR-071): convite de membros com papel, perfil comercial e assinatura de mensagem, catálogo de serviços com preços informados por humano, tabela de preços da Places para a estimativa e verificação das integrações configuradas por variável de ambiente — chaves do Google e endereço do Ollama — com teste de conexão (SCR-032). Automações ficam desligadas até que o teste de conexão passe e as políticas de contato estejam registradas.

### Loop de prospecção

Nova busca com segmento, cidade e raio (SCR-010) → estimativa de chamadas e custo, recusada se ultrapassar o teto → execução assíncrona → resultados em mapa e lista (SCR-011) → painel lateral com proveniência e presença digital sob demanda (SCR-012) → importação com revisão de duplicados (SCR-014). Buscas salvas e o histórico de execuções ficam em SCR-013, e reexecutar exige nova estimativa.

### Loop de campanha

Selecionar leads em `CONTACT_ALLOWED` sem supressão → gerar rascunhos com a IA local usando a assinatura do usuário → revisar e aprovar cada rascunho → agendar respeitando limite de taxa e janela de horário → acompanhar entregas e respostas no histórico da campanha (SCR-023). Lead inelegível é recusado com o motivo, e campanha sem aprovação não pode ser agendada.

### Loop de negociação

Cada mensagem recebida é ingerida uma única vez, classificada pelo AI Engine (intenção, objeções, sinais) e, quando a conversa está em `AI_ACTIVE`, ganha uma sugestão de resposta com citações do playbook (SCR-031). O backend decide a ação pelo [motor de decisão](contracts/README.md), na ordem de regras definida nos contratos: opt-out e supressão encerram o contato, e incerteza da IA, indisponibilidade do AI Engine ou política de canal não atendida resultam em espera ou handoff, nunca em envio. Responder automaticamente só acontece se a organização tiver habilitado essa opção.

### Transferência humana

O handoff muda a conversa para `HUMAN_PENDING` na mesma transação em que cria o registro `HumanHandoff`, com motivo, resumo e responsável, e notifica esse responsável in-app. A partir daí nenhum envio automático acontece. O vendedor aceita (`HUMAN_ACTIVE`), conduz a conversa e só devolve à IA por ação explícita e auditada.

## Critérios de aceite

O critério de cada requisito está na [matriz](spec/rastreabilidade.md). Para considerar o MVP pronto, além deles:

- Todo requisito **Deve** tem teste positivo, teste negativo e teste de autorização por papel e por organização.
- Os cenários críticos de handoff, opt-out e preço fora do catálogo passam em 100% das execuções do simulador.
- Um lead pode ser rastreado da busca que o originou até a proposta, com cada transição no histórico e na auditoria.
- Nenhum teste automatizado chama a Places API real ou um canal de mensagens real, e a CI nunca chama o Ollama; a avaliação com o modelo real é manual, no host.
- O painel mostra apenas números reproduzíveis a partir dos eventos gravados.

## Fora de escopo

- Disparo de mensagens não solicitadas sem permissão registrada, ou qualquer envio que ignore opt-out.
- Clonagem de sites de terceiros ou reaproveitamento de código sem licença.
- Cobrança, planos pagos e marketplace.
- Treinamento de modelo do zero e fine-tuning como requisito do MVP.
- Aplicativo móvel nativo.
- E-mail e push como canal de notificação no MVP (FR-NOTIF-002 é Pós-MVP).
