# PROJECT_CONTEXT — Fareja.AI

> Contexto de negócio e problema; documento autoritativo para o **porquê**. Para requisitos verificáveis consulte `docs/PRD.md`; para execução consulte `docs/spec/spec-driven-development.md`.

> **Estado da informação:** a existência das pastas `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/` e `README.md` foi observada em captura do repositório. Implementações e versões de dependências não foram auditadas.


> Origem estrutural: `PROJECT_CONTEXT(6).md`. Hierarquia de **9 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/PROJECT_CONTEXT(6).md`.

---

## Problema

Desenvolvedores e agências gastam tempo procurando empresas, conferindo sua presença digital, criando abordagens e acompanhando negociações em ferramentas desconectadas. Essa fricção dificulta converter prospecção em projetos. **Ausência de site é indicador potencial, não prova de necessidade nem autorização de contato.**


## Para quem

| Persona | Necessidade |
|---|---|
| Desenvolvedor independente | Encontrar projetos e gerir o atendimento |
| Agência digital pequena | Operar campanhas e acompanhar funil |
| Consultor comercial | Identificar oportunidades e assumir conversas |
| Administrador | Controlar permissões, políticas e auditoria |


## Proposta de valor

- Encontrar oportunidades com dados de origem rastreável.
- Preparar abordagens contextualizadas com IA local (Ollama + txtai).
- Qualificar demandas sem inventar vantagens ou pressionar o cliente.
- Transferir negociações qualificadas ao humano no momento adequado.
- Converter projetos ganhos em instâncias independentes do Website Studio.


## Objetivos de negócio

Prioridade: validar internamente o ciclo de geração de oportunidades e propostas. Monetização SaaS, cobrança e múltiplas organizações são capacidades preparatórias, **não escopo obrigatório do primeiro MVP**.


## Hipóteses a validar

- O buscador atual retorna candidatos com dados suficientes para triagem.
- A IA local identifica objeções e intenções relevantes em português.
- O handoff preserva o contexto sem respostas posteriores da IA.
- Previews próprios/licenciados ajudam a aumentar a clareza da proposta.


## Métricas de sucesso

| Indicador | Definição | Meta inicial |
|---|---|---|
| Leads qualificados | Empresas deduplicadas com problema potencial documentado | Linha de base a medir |
| Contatos autorizados | Contatos com evidência de permissão aplicável | 100% dos envios automáticos |
| Handoffs corretos | Solicitações de humano/compra transferidas e IA pausada | 100% em testes críticos |
| Erros de negócio/IA | Respostas inventadas, envio após opt-out, resposta após handoff | 0 nos cenários de aceite |
| Conversão | Oportunidades fechadas / oportunidades qualificadas | Meta após baseline |


## Escopo

| Módulo | Escopo |
|---|---|
| **Auth e organização** | identidade, RBAC, equipe e auditoria |
| **Prospecção** | pesquisa por segmento/cidade, origem, deduplicação, enriquecimento e qualificação |
| **Leads** | cadastro, tags, score explicável e opt-out |
| **Campanhas** | segmentação, revisão, agendamento e histórico |
| **Conversas** | mensagens, estados, handoff humano e mídia |
| **CRM** | pipeline, oportunidades, atividades e propostas |
| **Agente comercial** | Ollama, regras de estado e geração de respostas |
| **Conhecimento** | txtai, documentos autorizados, playbooks e versionamento |
| **Treinamento** | simulador, cenários, avaliação e regressão |
| **Notificações** | alertas, push/e-mail e solicitações de atendimento |
| **Website Studio** | templates próprios/licenciados, preview, editor e exportação |
| **Projetos** | contratação, tarefas, SEO/GEO, entrega |
| **Analytics** | eventos auditáveis, indicadores e conversão |

**Corte do MVP:** Dashboard, busca, leads, CRM, campanhas, conversas, AI Studio, laboratório e integrações. Website Studio é segunda fase, com contratos preparados agora.


## Riscos e dependências

| Risco | Mitigação |
|---|---|
| Canal de WhatsApp não oficial | Adapter substituível; jamais presumir imunidade a bloqueio |
| Dados de terceiros e LGPD | Registro de fonte, base legal, retenção e supressão |
| IA inventar fatos | Retrieval, validação de catálogo e testes de regressão |
| PC/Ollama desligado | Alertas de indisponibilidade e fallback para fila/pausa |
| Templates Framer/HTTrack | Somente projetos próprios ou licenciados, sem supor recuperação de fonte React |
