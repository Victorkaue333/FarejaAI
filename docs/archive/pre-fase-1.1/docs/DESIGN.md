# DESIGN.md — Fareja.AI

> Fonte de design: branding aprovado Fareja.AI, F dinâmico, paleta Tecnologia e Energia. Direção de UI: dashboard claro, denso e limpo, com suporte integral a tema escuro.


> Origem estrutural: `DESIGN(6).md`. Hierarquia de **24 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/DESIGN(6).md`.

---

## 1. Princípios

1. Marca como acento; conteúdo e dados com prioridade visual.
2. Tokens sem hex diretamente nos componentes.
3. Tema claro `#FFFFFF` e escuro `#262626`, preservando AA.
4. Responsivo, navegação por teclado e `prefers-reduced-motion`.
5. Animação contextual e discreta.


## 2. Fontes da verdade

Fonte primária: branding aprovado Fareja.AI e imagens/WebP fornecidas. Implementação planejada: `frontend/src/styles/tokens.css`, biblioteca de componentes e UI Lab, caminhos a verificar no repositório.


## 3. Cor

**Design:** branding F dinâmico; cores `#1A1F2B`, `#264653`, `#2A9D8F`, `#E9C46A`, `#F4A261`, `#FAF3E0`; modo claro com superfícies `#FFFFFF` e escuro com cinza `#262626`, verificando contraste. shadcn/ui + Tailwind, Sora/Inter, TanStack Query/Table, React Hook Form + Zod, Motion com `prefers-reduced-motion`. React Bits/Transitions.dev somente quando melhorarem compreensão ou feedback.


### Paleta da marca

**Design:** branding F dinâmico; cores `#1A1F2B`, `#264653`, `#2A9D8F`, `#E9C46A`, `#F4A261`, `#FAF3E0`; modo claro com superfícies `#FFFFFF` e escuro com cinza `#262626`, verificando contraste. shadcn/ui + Tailwind, Sora/Inter, TanStack Query/Table, React Hook Form + Zod, Motion com `prefers-reduced-motion`. React Bits/Transitions.dev somente quando melhorarem compreensão ou feedback.


### Superfície, borda e texto

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


### Semântica, ícone e status comercial

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 4. Tipografia

Sora para títulos e chamadas; Inter para formulários, tabelas e dados. Ajustar fallback e legibilidade em 320px.


## 5. Forma, sombra e motion

Microinterações 120–240ms; drawers 220–300ms; `prefers-reduced-motion` sem dependência de movimento para compreensão.


## 6. Componentes

Construir `AppShell`, `Sidebar`, `Header`, `KpiCard`, `LeadTable`, `LeadDrawer`, `OpportunityKanban`, `ConversationInbox`, `AiInspector`, `TemplatePreview` e controles de acessibilidade a partir de shadcn/ui.


### Design system (`@Fareja.AI/ui`, em `packages/ui/src`)

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


### Componentes do app (`apps/frontend/src/components/ui`)

Construir `AppShell`, `Sidebar`, `Header`, `KpiCard`, `LeadTable`, `LeadDrawer`, `OpportunityKanban`, `ConversationInbox`, `AiInspector`, `TemplatePreview` e controles de acessibilidade a partir de shadcn/ui.


### Superfícies (`SURFACE`)

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


### Utilitário `cn` e composição de classes

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 7. Layout e responsividade

Dashboard desktop com sidebar e conteúdo escalável; tablet com sidebar recolhível; mobile com navegação compacta, tabelas adaptadas e sem overflow horizontal acidental.


## 8. i18n na interface

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 9. Ícone e emoji

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 10. Tema claro/escuro

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 11. Acessibilidade

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 12. Prospecção e mapa

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 13. Marca e assets

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 14. Admin (`apps/admin-Fareja.AI`)

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 15. Nunca faça

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.


## 16. Divergências conhecidas

Aplicar tokens semânticos, contraste AA, feedback acessível e versões clara/escura. Estado: diretriz proposta, validar na UI Lab.
