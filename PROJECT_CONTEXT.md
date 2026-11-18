# PROJECT_CONTEXT — Fareja.AI

> Contexto de negócio da Fareja.AI: o **porquê** do produto. Requisitos verificáveis estão em [docs/PRD.md](docs/PRD.md) e seus identificadores em [docs/spec/rastreabilidade.md](docs/spec/rastreabilidade.md); decisões técnicas em [docs/DECISIONS.md](docs/DECISIONS.md).

> **Estado em 2026-11-18:** fase de especificação. Não há código no repositório; as hipóteses e metas abaixo ainda não foram medidas.

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/PROJECT_CONTEXT.md](docs/archive/pre-fase-1.1/PROJECT_CONTEXT.md).

---

## Problema

Quem vende serviços digitais para empresas locais — sites, presença no Google, automação de atendimento — perde a maior parte do tempo antes da venda: procurar empresas de um segmento em uma cidade, conferir se têm site e como está sua presença online, decidir se vale a abordagem, escrever a primeira mensagem e acompanhar respostas espalhadas entre planilhas, WhatsApp e anotações. Sem histórico único, o mesmo comércio é abordado duas vezes, pedidos de descadastro se perdem e conversas promissoras esfriam.

Há também um risco comercial e legal: dados públicos de empresas não equivalem a permissão de contato, e automatizar mensagens sem controle vira spam. A Fareja.AI trata **ausência de site como indício de oportunidade, nunca como prova de necessidade nem como autorização para contatar**.

## Para quem

| Persona | Situação típica | O que precisa da Fareja.AI | Papel provável (RBAC) |
|---|---|---|---|
| Desenvolvedor independente | Trabalha sozinho e alterna entre prospectar e entregar | Lista qualificada de empresas e lembrete de quem responder | `owner` |
| Agência digital pequena | Equipe pequena dividindo carteira e segmentos | Funil compartilhado, campanhas revisadas e distribuição de conversas | `owner` e `admin` |
| Vendedor ou consultor comercial | Recebe leads aquecidos e conduz até a proposta | Inbox com contexto, sugestões de resposta e handoff claro | `sales` |
| Sócio ou gestor | Acompanha resultados sem operar | Painel com números reproduzíveis | `viewer` |

## Proposta de valor

- **Prospecção com custo previsível:** busca por segmento, cidade e raio na Google Places API (New), com estimativa de chamadas e teto de gasto antes de executar.
- **Origem rastreável:** cada empresa carrega fonte, `place_id`, campos solicitados, data de coleta e expiração, o que permite cumprir os termos do Google e a LGPD.
- **Qualificação explicável:** score com regras versionadas e detalhamento de cada ponto, em vez de uma nota opaca.
- **IA local que ajuda sem decidir:** Ollama e txtai rodam na máquina da equipe, classificam intenções e sugerem respostas citando o playbook; o envio continua sob controle do backend e de pessoas.
- **Handoff humano garantido:** pedido de humano, intenção de compra ou dúvida da IA pausa a automação e notifica o responsável.
- **Fase seguinte:** projetos ganhos poderão virar sites a partir de templates próprios ou licenciados no Website Studio (Pós-MVP).

## Objetivos de negócio

1. **Validar internamente o ciclo completo** lead → qualificação → contato permitido → conversa → handoff → proposta, usado pela própria equipe da Fareja.AI antes de qualquer cliente externo.
2. **Reduzir o tempo entre busca e primeira abordagem**, medido a partir dos eventos do sistema, sem aumentar abordagens indevidas.
3. **Preparar a base multiorganização:** todo dado de negócio nasce com `organization_id` e RBAC desde o MVP, para que a oferta como SaaS não exija migração estrutural.

Cobrança, planos pagos, marketplace e treinamento de modelos próprios não fazem parte do primeiro MVP.

## Hipóteses a validar

| Hipótese | Evidência atual | Como validar |
|---|---|---|
| A lógica do repositório de referência leads-google-automation pode ser portada para o módulo `prospecting` com correções | **Auditoria de 2026-11-18:** o repositório usa a Places API (New) com `searchText` sobre uma grade hexagonal; deduplica por nome+endereço, sem `place_id`; descarta empresas que têm site, o que contradiz a regra da Fareja.AI e por isso não será portado como está; e guarda conteúdo do Google sem prazo, um risco de retenção | Portar grade e paginação com `place_id` como chave, field mask por etapa e `expires_at` (FR-PROS-001, FR-PROS-003, FR-LEAD-001); testes com a Places mockada |
| O custo da Places por busca cabe no orçamento de prospecção | Nenhuma medição; tabela de preços vigente a cadastrar (FR-ADMIN-001) | Estimativa obrigatória antes de cada execução e comparação com o consumo real (FR-PROS-002) |
| Um modelo local no Ollama identifica intenções e objeções em português com confiança útil | Nenhum modelo avaliado; servidor Ollama estava desligado na verificação | Cenários de regressão em pt-BR no simulador (FR-AI-005); modelo escolhido só após avaliação |
| O handoff preserva o contexto e a IA para de responder | Regra especificada no contrato `ConversationState`, sem implementação | Testes de unidade e ponta a ponta do handoff (FR-MSG-003) |
| Previews de site próprios ou licenciados aumentam a taxa de aceite de propostas | Nenhuma | Experimento na fase do Website Studio (FR-STUDIO-001, Pós-MVP) |

## Métricas de sucesso

Todas as métricas serão calculadas a partir de eventos reais do sistema (FR-ANALYTICS-001); nenhuma meta numérica é fixada antes de existir uma linha de base.

| Indicador | Definição | Meta inicial |
|---|---|---|
| Leads qualificados por busca | Leads que chegam a `QUALIFIED` dividido por candidatos importados | Linha de base nas primeiras buscas reais |
| Custo por lead qualificado | Custo estimado da Places dividido por leads em `QUALIFIED` | Linha de base |
| Contatos com permissão | Envios cujo lead estava em `CONTACT_ALLOWED` com permissão registrada | 100% dos envios |
| Respeito a opt-out e handoff | Envios após `OPTED_OUT` ou com conversa fora de `AI_ACTIVE` | Zero, inclusive nos testes críticos |
| Tempo até handoff | Intervalo entre o sinal de humano ou compra e o aceite pelo vendedor | Linha de base |
| Conversão | Leads que chegaram a `WON` dividido por leads que chegaram a `PROPOSAL` | Meta definida após linha de base |

## Escopo

| Módulo | Escopo resumido | Fase |
|---|---|---|
| Auth, organização e equipe | login, organização, convites, RBAC e auditoria | MVP |
| Prospecção | estimativa, busca em job, mapa, presença digital sob demanda, buscas salvas | MVP |
| Leads | importação sem duplicata, score explicável, tags, notas e ciclo de vida | MVP |
| Compliance | permissão de contato, opt-out permanente e retenção | MVP |
| Campanhas | rascunhos por IA com aprovação humana, agendamento com limite de taxa | MVP |
| CRM | funil kanban, atividades e propostas com valor humano | MVP |
| Conversas | inbox, ingestão idempotente, handoff e envio pela política do backend | MVP (canal real depende de ADR-07) |
| Agente de IA | provedor Ollama, classificação, sugestão, base de conhecimento, simulador | MVP |
| Notificações | in-app no MVP; e-mail e push depois | MVP / Pós-MVP |
| Analytics | painel com métricas derivadas de eventos | MVP |
| Website Studio | templates próprios ou licenciados, preview e exportação | Pós-MVP |
| Projetos | acompanhamento da entrega após o fechamento | Pós-MVP |

**Corte do MVP:** prospecção, leads, compliance, CRM, campanhas, conversas com sugestão de IA e handoff, configurações e painel. A lista completa de requisitos e prioridades está no [PRD](docs/PRD.md).

## Riscos e dependências

| Risco ou dependência | Impacto | Mitigação |
|---|---|---|
| Canal de WhatsApp sem decisão (ADR-07 em proposta) | Conversas não chegam a leads reais no MVP técnico | Gateway substituível só como interface; nenhum envio real até a decisão |
| Termos da Google Maps Platform sobre retenção e exibição | Migration de `companies` pode precisar mudar | Confirmar os termos vigentes antes da migration; `expires_at` em todo campo do Google |
| Custo da Places API acima do previsto | Prospecção cara ou interrompida | Estimativa prévia, teto por busca e por organização/dia, Place Details só para selecionados |
| LGPD e dados de terceiros | Sanção e dano reputacional | Base legal registrada, opt-out sem exclusão, retenção com job de expiração |
| IA inventar fatos, preços ou prazos | Proposta errada ou promessa indevida | Citações do playbook, validação de catálogo e cenários de regressão |
| Máquina com Ollama desligada | Sem sugestões nem classificação | Notificação de indisponibilidade e handoff automático para humano |
| Docker Desktop desligado ou sem memória suficiente | Ambiente local não sobe | Checagem do daemon antes de diagnosticar; Postgres e Redis podem rodar isolados |
| Direitos sobre templates de site | Exportar material sem licença | Somente templates próprios ou licenciados (ADR-11 em proposta) |
