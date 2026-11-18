# PRD — Fareja.AI

> Documento de Requisitos do Produto (o **quê**). Critérios detalhados e rastreabilidade no SDD. **Status: proposta para validação; não confundir com funcionalidades já implementadas.**


> Origem estrutural: `PRD(6).md`. Hierarquia de **14 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/PRD(6).md`.

---

## Visão

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.

**Não é:** ferramenta de spam, promessa automática de fechamento ou clonador de sites de terceiros.


## Personas

| Perfil | Objetivo | Contexto |
|---|---|---|
| Desenvolvedor | Conseguir contratos | Desktop no CRM e mobile nos alertas |
| Agência | Operar pipeline | Equipe e múltiplos segmentos |
| Vendedor | Assumir leads quentes | Inbox e propostas |
| Admin | Configurar IA, integrações e dados | Console seguro |


### Atores e acesso (RBAC)

| Papel | Permissões propostas |
|---|---|
| owner | Todas, inclusive integrações e segurança |
| admin | Gestão de usuários e campanhas |
| sales | Leads, CRM, conversas, propostas |
| viewer | Leitura limitada |

Políticas devem ser aplicadas no backend, não somente no frontend.


## Requisitos funcionais

| ID | Requisito | Prioridade |
|---|---|---|
| FR-AUTH-01 | Login e organização | Deve |
| FR-PROS-01 | Buscar/importar leads com proveniência | Deve |
| FR-LEAD-01 | Qualificar, deduplicar e suprimir contatos | Deve |
| FR-CAMP-01 | Criar campanhas revisadas e auditáveis | Deve |
| FR-CRM-01 | Gerir funil e propostas | Deve |
| FR-MSG-01 | Central de conversas e handoff | Deve |
| FR-AI-01 | Configurar Ollama + txtai e simular | Deve |
| FR-COMP-01 | Consentimento/opt-out e restrições de canal | Deve |
| FR-STUDIO-01 | Instanciar template e exportar código licenciado | Pós-MVP |
| FR-ANALYTICS-01 | Painel com métricas reais | Deve |


## Requisitos não-funcionais

| ID | Meta |
|---|---|
| NFR-01 | Compatível com desktop e mobile, sem overflow e com acessibilidade AA |
| NFR-02 | P95 de rotas críticas e latência de inferência medidas em teste, metas após baseline |
| NFR-03 | Autenticação, isolamento por organização e auditoria |
| NFR-04 | Português brasileiro; i18n extensível |
| NFR-05 | LGPD, retenção, opt-out e segurança de credenciais |
| NFR-06 | Containers com healthchecks e dados persistentes |
| NFR-07 | IA não decide livremente envio, preço ou handoff |


## Fluxos principais

1. Prospector existente retorna empresas com fonte, cidade, segmento e campos encontrados; normalizador registra `lead_sources`.
2. Deduplicação por identificador de origem, contatos normalizados e regras conservadoras; ausência de site é **sinal**, não prova.
3. Lead passa por revisão de qualidade, autorização de contato e supressões.
4. Campanha pode gerar rascunhos com IA local; envio depende de canal, autorização e controles.
5. Mensagens recebidas alimentam classificador Ollama + consulta txtai; motor determinístico decide `RESPOND`, `WAIT`, `HANDOFF`, `STOP`.
6. Pedido de humano, compra ou opt-out provoca transição atômica; após handoff IA não responde.
7. Vendedor assume, gera proposta e pode instanciar template de site por cliente; exportação somente de código próprio/licenciado.


### Onboarding e configuração da empresa

Criar conta, configurar identidade comercial, catálogo de serviços, modelos de IA e integrações; testar conexão antes de ativar automações.


### Loop de prospecção

Pesquisar por nicho e cidade → revisar presença digital → deduplicar → registrar fonte → importar lead.


### Loop de campanha

Selecionar contatos elegíveis → gerar rascunhos → revisão → agendar dentro da política de canal → acompanhar respostas.


### Loop de negociação

Responder por IA dentro de regras → consultar playbook → detectar intenção → transferir humano e pausar automação → proposta e fechamento.


### Transferência humana

**Transição atômica obrigatória:** `HUMAN_PENDING` impede novas respostas automáticas. Registrar resumo, contexto, responsável e notificação.


## Critérios de aceite

- FRs com testes positivos, negativos e autorização de acesso.
- Nenhum envio após opt-out ou handoff.
- Conexões de IA auditáveis e fallback seguro.
- Lead rastreável desde a fonte até a proposta.
- Tabelas e métricas derivadas de eventos reais.


## Fora de escopo

- Clonagem de sites de terceiros sem direitos; recuperação presumida de código Next via HTTrack.
- Automação irrestrita de mensagens não solicitadas.
- Cobrança SaaS, marketplace, treinamento do zero e fine-tuning como requisito do MVP.
