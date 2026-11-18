# ARCHITECTURE — Fareja.AI

> Arquitetura-alvo proposta, ainda não verificada contra o código. A estrutura física conhecida é `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/`. Não renomear pastas nem impor Turborepo sem auditoria.


> Origem estrutural: `ARCHITECTURE(6).md`. Hierarquia de **9 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/ARCHITECTURE(6).md`.

---

## Visão geral

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.
**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.


## Diagrama de componentes

```mermaid
flowchart TD
 U[Usuário] --> W[Frontend Next.js]
 W --> B[Backend NestJS]
 B --> P[Prospector existente]
 B --> A[AI Engine FastAPI]
 A --> O[Ollama local]
 A --> T[txtai]
 B --> G[Gateway de mensageria]
 B --> Q[Redis/BullMQ]
 B --> DB[(PostgreSQL)]
 Q --> WK[Worker]
```


## Camadas e responsabilidades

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


### Canais de distribuição

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.
**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.


## Integrações externas

| Integração | Contrato | Observações |
|---|---|---|
| Prospector existente | Adapter + DTO de lead | Repo a auditar; evitar duplicação |
| Ollama | HTTP interno, modelo configurável | `11434` default; não expor |
| txtai | Serviço Python, índices persistentes | RAG de materiais permitidos |
| WhatsApp | Gateway substituível | Baileys não oficial; regras de canal |
| Templates | SDK e manifesto versionado | Somente materiais com direitos |


## Decisões-chave

Ver `DECISIONS.md`: decisões propostas ADR-01 a ADR-12; só se tornam aprovadas após revisão técnica.


## Estratégia de escala

Começar com NestJS modular e serviços separados para runtimes distintos. Escalar workers e inferência após observar uso, filas e latência. Frontend e backend desacoplados por contratos.


### Evolução planejada: MVP → automação → Studio

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.
**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.
