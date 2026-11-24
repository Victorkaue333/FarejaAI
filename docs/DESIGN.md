# DESIGN.md — Fareja.AI

> Direção visual e de interação do app Fareja.AI: dashboard claro, denso e limpo, com tema escuro completo, construído sobre a marca aprovada (ADR-10). Desde a Fase 1.2 os tokens e componentes estão implementados em [`frontend/src/`](../frontend/src/); onde o código e este documento divergem, a divergência fica registrada na seção 16. Contexto de produto (usuários, princípios, compromissos de marca) em [PRODUCT.md](../PRODUCT.md).

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/docs/DESIGN.md](archive/pre-fase-1.1/docs/DESIGN.md).

---

## 1. Princípios

1. **Dados primeiro, marca como acento.** Tabelas, mapa e conversas ocupam o espaço; as cores da marca marcam ação, foco e estado.
2. **Nenhum hex em componente.** Toda cor sai de um token semântico definido em [`frontend/src/styles/tokens.css`](../frontend/src/styles/tokens.css).
3. **Estado nunca só por cor.** Status de lead e de conversa sempre têm rótulo em texto e, quando couber, ícone.
4. **A IA aparece como sugestão.** Toda saída da IA é visualmente distinta de uma mensagem enviada e exige ação humana explícita para virar envio.
5. **Movimento só quando explica.** Animação curta e contextual, sempre desligável por `prefers-reduced-motion`.

## 2. Fontes da verdade

| Fonte | Conteúdo | Estado |
|---|---|---|
| Branding aprovado da Fareja.AI | paleta, logotipos e fontes Sora e Inter | aprovado; os arquivos de logotipo já estão em [`frontend/public/`](../frontend/public/) |
| [DECISIONS.md](DECISIONS.md), ADR-10 | Design System derivado da marca, com shadcn/ui e Tailwind | aceito para planejamento |
| Este documento | tokens semânticos, padrões de componente e regras de uso | descreve o implementado; revisado em 2026-11-24 |
| [`frontend/src/styles/tokens.css`](../frontend/src/styles/tokens.css) | implementação dos tokens | implementado e testado por [`frontend/src/styles/tokens.test.ts`](../frontend/src/styles/tokens.test.ts) |
| [plano-fundacao §2 e §3.1](spec/plano-fundacao.md) | versões de Next.js, Tailwind, shadcn, Motion e biblioteca de mapa | proposta |

Em caso de conflito, a marca aprovada prevalece sobre este documento, e este documento prevalece sobre qualquer componente.

## 3. Cor

A paleta da marca tem seis cores; o app precisa ainda de neutros e de uma cor de erro, que não fazem parte da paleta aprovada e estão marcados como proposta abaixo. Os contrastes foram **calculados pela fórmula de luminância relativa do WCAG 2.x** em 2026-11-18. As telas foram inspecionadas visualmente nos dois temas em 2026-11-24 ([revisão](reports/revisao-design-2026-11-24.md)); a verificação com axe em componentes renderizados segue **PENDENTE**.

Limites usados: 4,5:1 para texto normal, 3:1 para texto grande (a partir de 24 px, ou 18,66 px em negrito) e 3:1 para bordas de componentes e indicador de foco.

### Paleta da marca

| Nome | Hex | Papel proposto | Contraste calculado |
|---|---|---|---|
| Azul-carbono | `#1A1F2B` | texto principal no tema claro; fundo da barra lateral | 16,47:1 sobre `#FFFFFF`; 14,87:1 com creme |
| Petróleo | `#264653` | links e texto de destaque no tema claro; preenchimento com texto branco | 10,08:1 sobre `#FFFFFF`; 1,56:1 sobre `#212328` (inutilizável como texto no escuro) |
| Turquesa | `#2A9D8F` | cor primária: botões, seleção, foco, estado da IA | 3,32:1 sobre `#FFFFFF` (só preenchimento ou texto grande); 4,96:1 com texto azul-carbono; 4,73:1 sobre `#212328`, 4,15:1 sobre o cartão escuro `#2A2D34` (nunca texto normal no escuro) |
| Dourado | `#E9C46A` | acento de destaque e alerta leve | 9,86:1 com texto azul-carbono; 1,67:1 sobre `#FFFFFF` (nunca como texto no claro) |
| Laranja | `#F4A261` | atenção: aguardando humano, prazos | 7,99:1 com texto azul-carbono; 2,06:1 sobre `#FFFFFF` (nunca como texto no claro) |
| Creme | `#FAF3E0` | texto principal (branco suave) no escuro e texto da barra lateral; deixou de ser superfície do tema claro | 14,20:1 sobre `#212328`; 12,45:1 sobre `#2A2D34` |

### Superfície, borda e texto

Implementado em [`frontend/src/styles/tokens.css`](../frontend/src/styles/tokens.css) (2026-11-18, UI-01) e verificado por [`frontend/src/styles/tokens.test.ts`](../frontend/src/styles/tokens.test.ts) nos dois temas. Tema claro: branco, limpo e minimalista. Tema escuro: fundo `#212328` (obrigatório) e degraus neutros pouco mais claros para dar elevação. Regra: cartão de indicador (KPI) usa a superfície neutra `bg-card`, com a cor da marca só no ícone ou no indicador. [`frontend/src/components/app/kpi-card.tsx`](../frontend/src/components/app/kpi-card.tsx) já segue a regra: desde 2026-11-19 o cartão é só rótulo, número, variação e escopo, sem ícone (as props `icon` e `tone` são aceitas e ignoradas).

| Token (`tokens.css` → utilidade) | Tema claro | Tema escuro | Contraste calculado (claro / escuro) |
|---|---|---|---|
| `--bg` → `bg-background` | `#FFFFFF` | `#212328` | — (sem gradiente: `--page-glow: none`) |
| `--surface-subtle` → `bg-muted`, `bg-subtle` | `#F6F7F9` | `#26292F` | texto 15,37:1 / 13,16:1; atenuado 5,64:1 / 6,18:1 |
| `--surface` → `bg-card` | `#FFFFFF` + sombra `--elevation-card` | `#2A2D34` (sem sombra) | texto 16,47:1 / 12,45:1; atenuado 6,05:1 / 5,84:1 |
| `--surface-overlay` → `bg-popover` (menus, diálogos, gavetas) | `#FFFFFF` + sombra `--elevation-overlay` | `#30333A` | texto 16,47:1 / 11,42:1; atenuado 6,05:1 / 5,36:1 |
| `--hover` → `bg-accent` (hover de menus e botões fantasmas) | `#F1F2F5` | `#383B43` | texto 14,72:1 / 10,11:1; atenuado 5,40:1 / 4,75:1 |
| `--text` → `text-foreground` | `#1A1F2B` | `#FAF3E0` | 16,47:1 / 14,20:1 sobre o fundo |
| `--text-muted` → `text-muted-foreground` | `#5C6370` | `#A4A9B2` | 6,05:1 / 6,66:1 sobre o fundo |
| `--border` (decorativa) | `#E4E6EB` | `#383B42` | 1,25:1 / 1,40:1: só separadores |
| `--border-strong` → `border-input` | `#80858E` | `#7D828C` | ≥ 3,46:1 / ≥ 3,28:1 em todas as superfícies |
| `--primary` / `--primary-foreground` | `#2A9D8F` / `#1A1F2B` | igual | rótulo 4,96:1; preenchimento 3,32:1 (branco) / 4,15:1 (cartão escuro) |
| `--link` | `#264653` | `#FAF3E0` sublinhado | 10,08:1 / ≥ 11,42:1 |
| `--focus-ring` → `ring` | `#2A9D8F` | `#2A9D8F` | ≥ 3,10:1 / ≥ 3,81:1 |
| `--accent` (shadcn) | alias de `--hover` | alias de `--hover` | o dourado da marca é `--highlight`, não `--accent` |
| `--highlight`, `--attention`, `--info`, `--success`, `--danger` | ver `tokens.css` | ver `tokens.css` | rótulos `-foreground` ≥ 4,5:1 nos dois temas |
| `--sidebar` / `--sidebar-foreground` | `#1A1F2B` / `#FAF3E0` | igual | 14,87:1 |
| `--sidebar-active` / `--sidebar-active-foreground` | `#264653` / `#FAF3E0` | igual | ≥ 4,5:1 (teste) |
| `--skeleton` / `--skeleton-highlight` → `bg-skeleton`, `animate-skeleton` | `#E4E7EC` / `#F1F3F6` | `#383B42` / `#43474F` | base 1,24:1 sobre o cartão nos dois temas (visível parado, com `prefers-reduced-motion`); pulso até o realce |

Os aliases do shadcn/ui (`--background`, `--foreground`, `--card`, `--popover`, `--muted`, `--accent`, `--destructive`, `--input`, `--ring`…) apontam para esses tokens e são expostos ao Tailwind 4 pelo bloco `@theme inline`. O `viewport.themeColor` usa [`frontend/src/styles/theme-color.ts`](../frontend/src/styles/theme-color.ts), que o teste mantém igual a `--bg`.

Texto branco sobre turquesa (3,32:1) não atinge AA para texto normal; o rótulo de botão primário usa azul-carbono.

### Paleta local de Conversas

Exceção pedida pelo Victor (2026-11-20): a tela Conversas usa cores de mensageiro (referência visual do WhatsApp Web, sem logotipo, nome ou ícone da marca) nos dois temas. Os valores ficam no bloco `.conversas-theme` / `.dark .conversas-theme` de `tokens.css`, que redefine os tokens neutros e repete os aliases do shadcn/ui (o `var()` resolve onde é declarado). A classe vai na raiz da tela e nas gavetas, menus e popovers dela (portais). O resto do app mantém a marca. `tokens.test.ts` roda todos os pares do app mais os pares abaixo nos dois temas.

| Papel (token) | Claro | Escuro | Observação |
|---|---|---|---|
| colunas `--bg` / cabeçalhos, busca, chips `--surface-subtle` | `#FFFFFF` / `#F0F2F5` | `#111B21` / `#202C33` | |
| hover `--hover` / selecionada `--tint-primary` | `#F5F6F6` / `#F0F2F5` | `#2A3942` / `#2A3942` | |
| texto `--text` / secundário `--text-muted` | `#111B21` / `#54656F` | `#E9EDEF` / `#99A6AE` | referência `#667781` (4,14:1 sobre `#F0F2F5`) e `#8696A0` (3,91:1 sobre `#2A3942`) reprovavam AA |
| acento `--primary` / texto sobre ele | `#008069` / `#FFFFFF` | `#00A884` / `#111B21` | branco sobre `#00A884` daria 3,0:1 |
| fundo do chat `--chat-bg` | `#EFEAE2` | `#0B141A` | |
| balão recebido `--bubble-in` / enviado `--bubble-out` | `#FFFFFF` / `#D9FDD3` | `#202C33` / `#005C4B` | hora e estado no balão enviado usam `--bubble-out-muted` (`#54656F` / `#B5CBC6`) |
| campo de mensagem `--field` | `#FFFFFF` | `#2A3942` | |
| chip ativo `--chip-active` / texto | `#E7FCE3` / `#008069` | `#0A332C` / `#00A884` | ativo também ganha contorno e peso (não só cor) |

Layout: a raiz da tela tem `data-layout="full"`; o `AppShell` reage por `:has()` (altura da janela, `main` sem margem), então as colunas encostam nas bordas e cada uma rola sozinha. Ao entrar em Conversas a barra lateral recolhe sem gravar preferência (script inline na primeira pintura e `useRouteCollapse` na navegação); expandir lá dentro vale até sair, e ao sair volta a preferência salva ou o padrão pela largura.

### Semântica, ícone e status comercial

Os estados vêm dos contratos [`LeadStatus`](contracts/schemas/LeadStatus.schema.json) e [`ConversationState`](contracts/schemas/ConversationState.schema.json). Cada um vira um selo com preenchimento, rótulo em português e ícone; o texto do selo usa a cor `-fg` do token, o que mantém o contraste igual nos dois temas.

| Estado | Rótulo na interface | Token do selo | Ícone sugerido |
|---|---|---|---|
| `NEW` | Novo | `--status-neutral` (`--color-surface-subtle` com `--color-text`) | círculo vazio |
| `RESEARCHED` | Pesquisado | `--status-neutral` | lupa |
| `QUALIFIED` | Qualificado | `--status-info` (petróleo com texto branco) | estrela |
| `CONTACT_ALLOWED` | Contato permitido | `--status-info` | escudo com marca |
| `CONTACTED` | Contatado | `--status-progress` (dourado com azul-carbono) | avião de papel |
| `REPLIED` | Respondeu | `--status-progress` | balão de fala |
| `INTERESTED` | Interessado | `--status-attention` (laranja com azul-carbono) | chama |
| `PROPOSAL` | Proposta | `--status-attention` | documento |
| `WON` | Ganho | `--status-success` (turquesa com azul-carbono) | troféu |
| `LOST` | Perdido | `--status-neutral` com texto atenuado | x |
| `OPTED_OUT` | Descadastrado | `--status-danger` (PENDENTE) | proibido |
| `AI_ACTIVE` | IA ativa | `--status-success` | faísca |
| `HUMAN_PENDING` | Aguardando humano | `--status-attention` | mão levantada |
| `HUMAN_ACTIVE` | Humano no controle | `--status-info` | pessoa |
| `AUTOMATION_PAUSED` | Automação pausada | `--status-progress` | pausa |
| `CLOSED` | Encerrada | `--status-neutral` | cadeado |

No tema escuro, o selo petróleo quase desaparece contra `#212328` (1,56:1); ele recebe contorno `--color-border-strong`.

## 4. Tipografia

| Uso | Família | Tamanho e peso propostos |
|---|---|---|
| Título de página | Sora | 24 px, 600 |
| Título de seção e de cartão | Sora | 18 px, 600 |
| Texto de interface, formulários | Inter | 14 px, 400; rótulos 500 |
| Tabelas e dados em grade | Inter | 13 px, 400, com `font-variant-numeric: tabular-nums` |
| Legendas e metadados | Inter | 12 px, 400, cor `--color-text-muted` |

As duas fontes são carregadas por `next/font`, com subconjunto latino e fallback de sistema (`system-ui`) para evitar salto de layout. Em 320 px nenhum título quebra em mais de duas linhas; títulos longos são truncados com o texto completo disponível em dica.

## 5. Forma, sombra e motion

- **Raio:** 8 px em cartões, campos e botões; 999 px em selos de status; 12 px em painéis laterais e modais.
- **Sombra:** leve, em dois níveis (`shadow-card` e `shadow-overlay`). No escuro o cartão não tem sombra: a elevação vem dos degraus `#212328` → `#26292F` → `#2A2D34` → `#30333A`.
- **Durações:** microinterações de 120 a 240 ms; abertura de painel lateral e gaveta de 220 a 300 ms; nada acima de 400 ms.
- **Biblioteca:** Motion para transições de layout e presença; com `prefers-reduced-motion: reduce`, as transições viram troca instantânea de opacidade ou nada.
- **Efeitos de vitrine:** React Bits e Transitions.dev só entram quando um efeito melhora a compreensão ou o retorno de uma ação, com a justificativa registrada no PR.

## 6. Componentes

Componentes de produto, montados sobre primitivos do shadcn/ui. Os nomes abaixo são os papéis do desenho; no código, os componentes compartilhados ficam em [`frontend/src/components/app/`](../frontend/src/components/app/) (`AppShell`, `Sidebar`, `Header`, `KpiCard`, `StatusBadge`, `ScoreBadge`, `SectionCard`, `DataTable`, gráficos em `charts/`) e os de tela em `frontend/src/ui/pages/<Tela>/sections/` e `frontend/src/features/<feature>/components/`.

| Componente | Telas | Observação |
|---|---|---|
| `AppShell`, `Sidebar`, `Header` | todas | navegação por módulo, troca de tema, notificações |
| `KpiCard` | SCR-002, SCR-060 | rótulo, escopo ("agora" ou o período) sempre abaixo do rótulo, número preso ao pé do cartão para alinhar a fileira; sem dado fictício |
| `SearchForm`, `CostEstimate` | SCR-010 | estimativa visível antes do botão de executar |
| `ProspectMap`, `CandidateList`, `CompanyPanel` | SCR-011, SCR-012 | ver seção 12 |
| `LeadTable`, `LeadDrawer`, `ScoreBreakdown` | SCR-020, SCR-021 | score sempre com detalhamento das regras |
| `OpportunityKanban` | SCR-022 | alternativa por teclado e por menu para mover cartões |
| `CampaignEditor`, `DraftReview` | SCR-023 | aprovação explícita por rascunho |
| `ConversationInbox`, `AiInspector`, `HandoffBanner` | SCR-030, SCR-031 | sugestão da IA separada da linha do tempo de mensagens |
| `StatusBadge` | várias | única forma de exibir `LeadStatus` e `ConversationState` |

### Design system (tokens em `frontend/src/styles/tokens.css`)

Não há pacote de UI compartilhado: o Design System vive dentro de [`frontend/`](../frontend/). `tokens.css` declara as variáveis da seção 3 em `:root` (tema claro) e em `.dark` (tema escuro). O Tailwind 4 consome essas variáveis pelo bloco `@theme`, e as variáveis que o shadcn espera (`--background`, `--foreground`, `--primary`, `--ring` e as demais) são aliases dos tokens semânticos, nunca valores próprios. Qualquer cor nova entra primeiro em `tokens.css` e neste documento.

### Componentes do app (`frontend/src/components/ui`)

Os primitivos do shadcn/ui (botão, campo, seleção, diálogo, gaveta, abas, dica, selo, alternância) ficam em [`frontend/src/components/ui`](../frontend/src/components/ui) e são ajustados aos tokens. Componentes de produto ficam em [`frontend/src/components/app`](../frontend/src/components/app), `frontend/src/features/<feature>/components` e `frontend/src/ui/pages/<Tela>/sections`, e só importam primitivos dessa pasta; nenhum componente de feature estiliza cor diretamente.

### Superfícies (`SURFACE`)

| Nível | Uso | Token |
|---|---|---|
| Base | fundo da página e da área de trabalho | `--color-bg` |
| Elevada | cartões, tabelas, painéis | `--color-surface-raised` |
| Sutil | agrupamentos, linhas alternadas, áreas de filtro | `--color-surface-subtle` |
| Sobreposição | diálogos, gavetas, menus | `--color-surface-raised` com sombra de sobreposição no claro e borda `--color-border` no escuro |
| Navegação | barra lateral | `--color-sidebar` |

### Utilitário `cn` e composição de classes

A função `cn` ([`frontend/src/lib/utils.ts`](../frontend/src/lib/utils.ts)) combina `clsx` 2.1 com `tailwind-merge` 3.7 para resolver conflitos de classes Tailwind; variantes de componente (tamanho, intenção, estado) são declaradas com `class-variance-authority` 0.7. Regras de uso: classes condicionais sempre passam por `cn`, e variantes nunca recebem hex ou valor arbitrário.

## 7. Layout e responsividade

| Largura | Layout |
|---|---|
| a partir de 1280 px | barra lateral fixa, conteúdo em grade; mapa e lista lado a lado na prospecção |
| 768 a 1279 px | barra lateral recolhível em ícones; painel da empresa sobre o mapa |
| 320 a 767 px | navegação compacta no topo; tabelas viram lista de cartões; mapa e lista em abas |

Os três pontos de verificação são 320, 768 e 1280 px (NFR-001). Nenhuma página pode ter rolagem horizontal acidental; tabelas largas rolam dentro do próprio contêiner, com a primeira coluna fixa.

## 8. i18n na interface

A interface é em português do Brasil (NFR-004). Datas, números e valores em reais são formatados com `Intl` na localidade `pt-BR`; nada de formatação manual de moeda. Os valores dos enums dos contratos nunca aparecem crus na tela: cada um tem rótulo traduzido em [`frontend/src/lib/labels.ts`](../frontend/src/lib/labels.ts), como os da seção 3. Não há biblioteca de i18n: os demais textos estão escritos direto nos componentes (divergência registrada na seção 16).

## 9. Ícone e emoji

Ícones de traço uniforme, em 16 px nas tabelas e 20 px na navegação, com a cor do texto ao lado. Biblioteca: lucide-react. Ícone que acompanha texto recebe `aria-hidden="true"`; botão só com ícone recebe `aria-label` e dica. Emoji não é usado na interface do produto, inclusive em selos e notificações.

## 10. Tema claro/escuro

- **Preferência:** `light | dark | system`, salva em `localStorage` (`fareja-theme`, leitura e escrita em `try/catch`); sem escolha, segue `prefers-color-scheme`.
- **Sem clarão:** `themeInitScript` ([`frontend/src/components/app/theme-script.ts`](../frontend/src/components/app/theme-script.ts), módulo sem `'use client'`) roda no `<head>` antes da pintura e aplica no `<html>` a classe `dark`, `data-theme` e `color-scheme`. O `<html>` tem `suppressHydrationWarning` e os hooks usam `useSyncExternalStore` com valor de servidor fixo, sem aviso de hidratação.
- **Sincronia com o sistema:** com preferência `system`, o script do `<head>` e os hooks escutam a mudança de `prefers-color-scheme` e reaplicam o tema sem recarregar.
- **API** ([`frontend/src/components/app/theme.tsx`](../frontend/src/components/app/theme.tsx)): `useThemePreference()`, `useResolvedTheme()`, `setThemePreference()`, `applyTheme()` e `ThemeMenu` (menu Claro/Escuro/Seguir o sistema).
- **`ThemeToggle`** ([`frontend/src/components/app/theme-toggle.tsx`](../frontend/src/components/app/theme-toggle.tsx)): botão de ícone sol/lua com 36 px fixos, rótulo que diz o tema de destino ("Ativar tema escuro"), dica pelo `Tooltip` e operável por teclado. O estado vai no rótulo, por isso não há `aria-pressed`. O posicionamento no cabeçalho fica com o dono do shell.
- Cada tela é revisada nos dois temas antes de ser considerada pronta.

## 11. Acessibilidade

- Meta: WCAG 2.2 nível AA (NFR-001), verificada com axe nos testes de componente e nos três pontos de largura.
- Foco sempre visível com `--color-focus-ring` de 2 px e deslocamento de 2 px; a ordem de tabulação segue a ordem visual.
- O kanban oferece mover cartões por teclado e por menu, além de arrastar.
- O mapa tem equivalente em lista com os mesmos dados e filtros; selecionar na lista destaca o marcador.
- Mudanças de estado relevantes (handoff criado, busca concluída, erro de orçamento) são anunciadas por região `aria-live`.
- Formulários associam rótulo, ajuda e erro ao campo; erro nunca é indicado só pela cor.

## 12. Prospecção e mapa

- **Biblioteca:** duas, por fonte de dados. Padrão: Leaflet + `react-leaflet` com mapa base OpenStreetMap e atribuição visível ([`frontend/src/features/prospeccao/components/osm-map.tsx`](../frontend/src/features/prospeccao/components/osm-map.tsx), FR-PROS-007). Com chave do Google configurada: `@vis.gl/react-google-maps` com `@googlemaps/markerclusterer` (`prospect-map.tsx`). Ambas carregadas por importação dinâmica apenas na rota de prospecção.
- **Configuração:** chave do navegador e Map ID vêm de `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` e `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID`; o estilo do mapa é definido no Map ID, não em código.
- **Exibição:** resultados da Places API só aparecem sobre o mapa Google, com a atribuição exigida visível (FR-PROS-004). Resultados do motor local de busca no Google Maps aparecem sobre o mapa OSM com o aviso "dados do Google Maps (coleta não oficial)" na faixa do topo e no mapa.
- **Marcadores:** cor por faixa de score usando os tokens de status, com número ou ícone dentro do marcador para não depender de cor; selecionado ganha anel `--color-focus-ring`.
- **Painel lateral:** proveniência (fonte, data de coleta, expiração), presença digital sob demanda e botão de importar; o botão de Place Details mostra o custo estimado antes da chamada.
- **Estimativa:** o formulário de busca mostra chamadas previstas e custo antes de habilitar a execução; teto atingido aparece como erro explicado, não como botão desabilitado sem motivo.

## 13. Marca e assets

Os logotipos aprovados já estão em [`frontend/public/`](../frontend/public/) e não devem ser recriados, redesenhados ou recoloridos.

| Arquivo | Uso |
|---|---|
| [`fareja-logo-horizontal.webp`](../frontend/public/fareja-logo-horizontal.webp) | cabeçalho e tela de login no tema claro |
| [`fareja-logo-horizontal-dark.webp`](../frontend/public/fareja-logo-horizontal-dark.webp) | cabeçalho e tela de login no tema escuro |
| [`fareja-logo-vertical.webp`](../frontend/public/fareja-logo-vertical.webp) | estados vazios e telas de onboarding no tema claro |
| [`fareja-logo-vertical-dark.webp`](../frontend/public/fareja-logo-vertical-dark.webp) | estados vazios e telas de onboarding no tema escuro |
| [`fareja-app-502x502.webp`](../frontend/public/fareja-app-502x502.webp) | ícone do app no manifesto web e em compartilhamentos |
| [`fareja-app-badge-502x502.webp`](../frontend/public/fareja-app-badge-502x502.webp) | barra lateral recolhida e avatar do sistema em notificações |
| [`fareja-favicon-512.webp`](../frontend/public/fareja-favicon-512.webp) | ícone de alta resolução (atalho na tela inicial) |
| [`fareja-favicon-64.webp`](../frontend/public/fareja-favicon-64.webp) | favicon da aba do navegador |

O mapeamento acima é proposta de uso. A inspeção visual de 2026-11-18 confirmou que a variante horizontal `-dark` tem a palavra "Fareja" em tom claro, própria para fundo escuro, enquanto a versão padrão a traz em tom escuro; o contraste sobre `#212328` e `#1A1F2B` ainda precisa ser conferido em tela. Favicon em WebP não é aceito por todos os navegadores; a necessidade de uma versão em ICO ou PNG está registrada na seção 16.

## 14. Admin (área de configurações em `frontend/`)

Não há aplicação de administração separada. As configurações são rotas de `src/app/(app)/configuracoes` dentro do mesmo frontend, cobrindo organização, equipe e perfil (SCR-070) e integrações e compliance (SCR-071). A interface esconde ou desabilita o que o papel não pode alterar e explica o motivo, mas a permissão é sempre decidida pelo backend. Chaves do Google e endereço do Ollama são configurados por variável de ambiente e nunca digitados na interface (FR-INT-002, FR-AI-001); as telas SCR-071 e SCR-032 apenas mostram se cada integração está configurada e oferecem o teste de conexão. Ações de risco, como registrar uma supressão, pedem confirmação e informam que serão auditadas.

## 15. Nunca faça

- Usar hex, `rgb()` ou valor arbitrário de cor dentro de componente.
- Pôr texto branco sobre turquesa, ou texto dourado, laranja ou turquesa sobre fundo branco.
- Indicar estado de lead ou de conversa apenas pela cor.
- Mostrar a sugestão da IA com a mesma aparência de mensagem enviada, ou enviar com um único clique sem revisão quando a política exige aprovação.
- Exibir dados da Places fora do mapa Google ou sem atribuição.
- Recriar, distorcer ou recolorir os logotipos de [`frontend/public/`](../frontend/public/).
- Usar emoji na interface do produto.
- Adicionar efeito de React Bits ou Transitions.dev sem justificativa registrada.
- Esconder o custo de uma busca ou de um Place Details antes da execução.

## 16. Divergências conhecidas

- **Turquesa como primária:** a cor primária da marca tem 3,32:1 sobre branco, abaixo de AA para texto normal; por isso o rótulo do botão primário é azul-carbono e links no claro usam petróleo.
- **Petróleo no tema escuro:** 1,56:1 sobre `#212328`; não serve como texto nem como preenchimento sem contorno.
- **Link no tema escuro:** turquesa passa sobre `#212328` (4,73:1), mas não sobre o cartão `#2A2D34` (4,15:1); por isso o link escuro usa a cor do texto com sublinhado, o que precisa ser validado com a marca.
- **Cores fora da paleta aprovada:** os neutros dos dois temas (seção 3) são propostas técnicas e precisam de aval da marca, exceto `#212328`, definido pelo owner; a cor de erro (`--danger`, `#B3261E` / `#F28B82`) segue como proposta.
- **Barra lateral no escuro:** `#1A1F2B` contra o fundo `#212328` dá só 1,05:1; a separação depende de uma borda no shell.
- **Verificação em tela:** os contrastes deste documento são calculados, não medidos em componentes reais; a verificação com axe está PENDENTE.
- **Favicon em WebP:** os arquivos existentes são WebP; navegadores que não aceitam WebP como favicon exigiriam uma versão derivada, que só pode ser gerada a partir do arquivo aprovado, nunca redesenhada.
- **Cores do logotipo:** na inspeção visual, o laranja e o amarelo do símbolo parecem mais saturados que `#F4A261` e `#E9C46A`; a diferença não foi medida e não autoriza alterar os arquivos aprovados.
- **Campos sem contorno em Conversas:** a busca e o campo de mensagem seguem o visual de mensageiro, sem borda (só preenchimento, ícone e texto de exemplo). Isso não cumpre o 3:1 de contorno de componente desta seção; o foco continua visível. Se a revisão de acessibilidade exigir, volta `border-input`.
- **UI Lab:** a versão anterior deste documento citava um laboratório de componentes, que não consta do plano da fundação; a forma de revisar componentes isolados está PENDENTE.
- **Mapa sobre OSM com dados do Google Maps:** a seção 15 proíbe exibir dados da Places fora do mapa Google. O motor local (coleta não oficial no Google Maps) exibe seus resultados sobre o mapa OSM. A regra foi escrita para a Places API; se vale também para a coleta não oficial é decisão pendente do Victor.
- **i18n:** a seção 8 previa arquivos de mensagens por feature; o código tem só os rótulos de enum em `labels.ts` e o resto do texto direto nos componentes.
- **Barra lateral do item ativo:** o item ativo da navegação usa uma barra vertical à esquerda. Fica como está (identidade atual), registrado para uma próxima revisão visual.
