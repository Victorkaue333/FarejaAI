# Refinamento UI/UX — relatório final (UI-01 a UI-06 + QA UI-05)

Data: 2026-11-18. Escopo: só `frontend/`. Nada foi commitado. Backend, AI Engine, Prisma, migrations, WhatsApp real e chamadas pagas não foram tocados.

> Origem das seções UI-01..UI-06: não havia relatório anterior nesta pasta. Os resumos abaixo vêm do briefing do Tech Lead e da leitura do código atual; não refazem o trabalho dos agentes anteriores. O que o QA (UI-05) conferiu por execução está marcado como tal.

## 1. Resumo por etapa

| Etapa | O que mudou | Áreas de arquivo | Conferido pelo QA |
| --- | --- | --- | --- |
| UI-01 Tokens de cor | Fundo claro `#FFFFFF`, escuro `#212328`; degraus neutros de superfície; testes de contraste AA para todo par texto/fundo e regra "cor só em tokens.css". | `src/styles/tokens.css`, `src/styles/tokens.test.ts`, `src/styles/theme-color.ts` | Testes passam; tema escuro já aplicado no `DOMContentLoaded` (sem flash). |
| UI-02 Shell | Sidebar recolhível (estado em `localStorage` `fareja-sidebar`, expandida por padrão a partir de 1280 px), menu móvel em Sheet, botão de tema no header. Busca do header removida de propósito. | `src/components/app/{sidebar,sidebar-state,header,app-shell,theme*}.tsx` | Recolher + recarregar mantém `collapsed`; 1440 abre expandida, 1024/768/375 recolhida; Sheet móvel prende e devolve o foco. |
| UI-03 Ícones e carregamento | 8 ícones animados (lucide-animated, MIT, copiados), skeletons, spinner, progresso. | `src/components/app/animated-icon.tsx`, `src/components/app/loading/*` | Só testes unitários e os prints anteriores `loading-*.png`; não reavaliado visualmente. |
| UI-04 Conversas | Layout em 3 colunas tipo WhatsApp; `?state=` e `?c=` na URL; conversa encerrada bloqueia o composer; opt-out bloqueia envio; "Enviar sugestão" só copia. | `src/ui/pages/Conversas/**`, `src/features/conversas/**` | `?c=` muda ao abrir conversa; `?state=CLOSED` lista 2; encerrada e opt-out com composer desabilitado e aviso; HUMAN_ACTIVE habilitado. |
| UI-06 Dashboard e CRM | Seletor de período `?period=`, KPIs como links, gráficos SVG (série temporal, funil, barras) com tooltip, legenda, teclado e tabela para leitor de tela; CRM com parâmetros na URL (`view/status/tag/stage/period/lead`), visão de oportunidades, identidade do lead v2 (seção NameReview no drawer, selo "Nome a confirmar", notificação `NAME_REVIEW`). | `src/ui/pages/Dashboard/**`, `src/components/app/charts/**`, `src/features/dashboard/**`, `src/ui/pages/CRM/**`, `src/features/crm/lib/crm-params.ts` | Setas e End percorrem os dias do gráfico e atualizam o `role=status`; drawer do CRM abre por `?lead=` e prende o foco. |

## 2. Dashboard

- Período padrão "7 dias". O item selecionado tem texto carbono sobre turquesa (4,96:1, computado no navegador).
- Os 5 KPIs são links: Leads no CRM, Conversas abertas, Oportunidades abertas, Fechados e Valor ganho.
- Gráfico "Desempenho no período": barras e linhas, legenda que liga e desliga séries (`aria-pressed`), navegação por teclado (`role=group`, `tabIndex=0`) e tooltip anunciado em `role=status`.
- Funil, "Oportunidades por nicho", "Valor de propostas por etapa", "Metas", "Oportunidades quentes" e "Atividades" renderizam nos dois temas sem rolagem horizontal em 1440, 1024, 768 e 375.
- **Correção UI-05:** as cores das séries do gráfico mudaram (seção 4).
- Observação estética, não corrigida: em 1440 o cartão "Desempenho no período" estica até a altura do funil e fica com muito espaço vazio abaixo do gráfico.

## 3. Resultado do QA visual

Ambiente: build de produção (`next build` + `next start --port 3220`), `NEXT_PUBLIC_DATA_SOURCE=mock`, `NEXT_PUBLIC_DEV_AUTOLOGIN=false`, Chromium via `playwright-cli`. Métricas automáticas por combinação:

- rolagem horizontal do documento (`scrollWidth > clientWidth`);
- elementos fora da viewport sem contêiner com overflow;
- erros de console e `pageerror`;
- tema aplicado (`data-theme`);
- estado da sidebar.

Foram 9 telas × 4 larguras × 2 temas = 72 combinações. Depois das correções: **0 com rolagem horizontal, 0 com elemento fora da viewport, 0 erros de console.**

Legenda: **ok (visto)** = print aberto e conferido a olho; **ok (métrica)** = só as métricas automáticas; **corrigido** = defeito encontrado e corrigido nesta etapa.

| Tela | 1440 claro | 1440 escuro | 1024 claro | 1024 escuro | 768 claro | 768 escuro | 375 claro | 375 escuro |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Login | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (visto) | ok (métrica) |
| Dashboard | ok (visto) | ok (visto) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (visto) | ok (métrica) |
| Prospecção | ok (visto) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | corrigido (abas) | corrigido (abas, visto) |
| CRM kanban | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | corrigido (visto) | corrigido |
| CRM tabela (+ drawer em 1440 claro) | ok (visto) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (visto; tabela rola dentro do cartão) | ok (métrica) |
| CRM oportunidades | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) |
| Conversas (lista) | ok (visto) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (visto) | ok (métrica) |
| Conversas (chat aberto) | ok (só comportamento do composer) | — | ok (métrica) | — | — | ok (métrica) | ok (visto) | — |
| Agente IA | ok (métrica) | ok (métrica, Simulações vista) | ok (métrica) | ok (métrica) | ok (métrica) | ok (visto) | ok (visto) | ok (métrica) |
| Studio | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | ok (métrica) | corrigido (visto) | corrigido |

Estados:

- **Vazio:** verificado com uma busca sem resultado no CRM. O print `crm-vazio-1440-light.png` mostra "Nenhum lead com esses filtros" e "0 de 15 leads".
- **Carregando:** só pelos prints anteriores do UI-03 e de passagem, nas abas da Prospecção com "(…)".
- **Erro:** **NÃO TESTADO**. No modo mock não há rede para interceptar. Os erros de rota são cobertos só pelos testes unitários do `ErrorState`/`describeError`.

Artefato de captura: nos prints de página inteira, a sidebar termina em 900 px. Ela é `sticky top-0 h-dvh` (`sidebar.tsx`), então no navegador acompanha a rolagem. Não é defeito.

### Teclado e acessibilidade (verificado por script)

- **Ordem de Tab em `/dashboard` (1440):** "Pular para o conteúdo" → logo → Recolher menu → 6 itens da navegação → Notificações → Tema → Conta → período → KPIs.
- **Foco:**
  - Na sidebar (fundo carbono, nos dois temas) o contorno turquesa é bem visível (`foco-1440-light.png`, `foco-1440-dark.png`).
  - Nos controles shadcn sobre superfície clara (botões, toggles, abas) o anel é `ring-ring/50`: turquesa a 50% sobre branco, fraco e abaixo de 3:1 a olho (`foco-periodo-1440-light.png`, foco por teclado em "30 dias"). **Corrigido depois pelo Tech Lead** (ver seção 5).
- **Gráfico:** recebe foco; ArrowRight e End mudam o dia anunciado ("sex. 13/11 … Leads criados 20 …" / "qua. 18/11 …").
- **Drawer do lead no CRM:**
  - abre por teclado e prende o foco por 25 Tabs;
  - Esc fecha e limpa `?lead=`;
  - **antes da correção** o foco ia para `BODY` na visão tabela; **depois**, volta ao botão da linha;
  - na visão kanban o foco já voltava ao cartão.
- **Menu móvel (Sheet, 375):** o foco inicial vai para "Fechar", fica preso dentro do Sheet e, com Esc, volta para "Abrir menu de navegação".
- **Conversas por teclado (1440):**
  - Ordem de Tab: shell → busca → filtros (Todas, Abertas, Aguardando humano, Mais filtros) → itens da lista.
  - Enter no item abre a conversa (`?c=`) e mantém o foco no item.
  - Depois seguem: os demais itens → Histórico comercial → Canal → Simulação → painel do agente (Enviar sugestão, Gerar nova sugestão, Assumir, Pausar).
  - O composer fica fora da ordem quando está desabilitado (conversa em IA ativa).
- **Painel Agente IA em Sheet (Conversas, 768):** abre com Enter no botão "Agente IA", o foco inicial vai para "Enviar sugestão", fica preso por 30 Tabs e, com Esc, volta ao botão "Agente IA".
- **Conversas (estado do composer):**
  - encerrada (Barbearia): composer desabilitado + aviso;
  - opt-out (Moda Essencial): composer desabilitado + "O contato pediu para não receber mensagens. O envio está bloqueado.";
  - HUMAN_ACTIVE (PetAmigo): composer habilitado.

## 4. Correções feitas pelo UI-05

| # | Problema (evidência) | Correção | Arquivos |
| --- | --- | --- | --- |
| 1 | Cores do gráfico: o laranja `--chart-3` (#f4a261) tinha 2,01:1 sobre o cartão claro. O validador da paleta (`validate_palette.js` do skill dataviz) reprovava petróleo (croma 0,044, L 0,375) e creme no escuro (banda e croma). | Claro: `--chart-1 #1d6fa5`, `--chart-2` turquesa da marca (mantido), `--chart-3 #c2620f`. Escuro: `--chart-1 #5c82da`, `--chart-2` turquesa, `--chart-3 #da720d`. O validador passa as 5 verificações nos dois temas: separação daltônica ΔE ≥ 13,5, visão normal ≥ 15,4, todas ≥ 3:1 sobre o cartão (`#ffffff` / `#2a2d34`). O teste de tokens agora também exige `chart-3` ≥ 3:1. | `src/styles/tokens.css`, `src/styles/tokens.test.ts` |
| 2 | Envio em Conversas: o 422 `CONTACT_ADDRESS_INVALID` mostrava o `detail` técnico do backend ("Contato sem telefone E.164 válido."). | `describeError` traduz o código para "Não foi possível enviar: este contato não tem um número de WhatsApp válido cadastrado. Confira o telefone do lead no CRM." A correção ficou no ponto comum, então vale para todo `describeError`. **Coberto só por teste unitário**: o mock não gera esse erro e a UI não foi exercitada contra o backend real. | `src/lib/api/errors.ts`, `src/lib/api/errors.test.ts` (novo) |
| 3 | CRM em 375: as abas Kanban/Tabela/Oportunidades estouravam o cartão (rolagem horizontal 378/375). | Ícones das abas ocultos abaixo de 640 px. | `src/ui/pages/CRM/CRMPage.tsx` |
| 4 | Prospecção em 375: a aba "Revisar (3)" quebrava para fora do fundo das abas e sobrepunha o aviso. O `h-auto` perdia para a variante `h-9` do `TabsList`. | `group-data-[orientation=horizontal]/tabs:h-auto` | `src/features/prospeccao/components/dedup.tsx` |
| 5 | Studio em 375: na lista de Projetos, o nome e a linha de detalhe eram cortados para 8 px ("T" / "L"). | Texto com `basis-40`, então o selo e o link quebram para a linha de baixo. | `src/ui/pages/Studio/sections/projects-list.tsx` |
| 6 | CRM tabela: ao fechar o drawer o foco ia para `BODY`. A causa: as colunas memorizadas dependiam de `params`, eram recriadas a cada mudança de URL e a linha remontava. | Os filtros atuais ficam num `useRef`, sincronizado em `useEffect` e lido por `setFilters`. As colunas não dependem mais da URL. O foco volta ao botão da linha. | `src/ui/pages/CRM/CRMPage.tsx` |

Nenhuma dependência nova. Documentação: `docs/DESIGN.md` e `frontend/README.md` não citam as cores das séries, então não há divergência a atualizar.

## 5. Pendências (não corrigidas)

Lacunas de backend já conhecidas:

- A lista de conversas não traz prévia da última mensagem, contador de não lidas nem flag de handoff.
- Não há rota para o último resultado da IA.
- A "temperatura" do lead não está definida.
- O modo `api` do UI-06 nunca foi renderizado contra o backend vivo.

Encontradas no QA:

1. As linhas da tabela do CRM ainda remontam enquanto `transition.isPending` muda, durante um "Mover". É anterior ao UI-05. Se o foco estiver na linha nesse momento, pode se perder.
2. O placeholder da busca em Conversas (1440) é cortado ("contato ou"). Estético.
3. O cartão "Desempenho no período" tem espaço vazio grande em 1440 (seção 2).
4. O CRM não permite editar o telefone do lead. A nova mensagem de `CONTACT_ADDRESS_INVALID` pede para conferir o telefone, mas corrigi-lo exige outro fluxo (pedido de produto).
5. ~~**Anel de foco fraco nos primitivos shadcn**~~ — **corrigido pelo Tech Lead após o QA**: `focus-visible:ring-ring/50` → `focus-visible:ring-ring` (opaco) em 9 primitivos de `components/ui/` (badge, button, checkbox, input, scroll-area, select, tabs, textarea, toggle). O token `--focus-ring` já tem teste de 3:1 contra bg/surface/overlay. Gates depois: typecheck, lint e format limpos; 278/278 testes. Sem novo print.
6. Não verificado: estados de erro na UI, o tooltip "Recolher menu lateral" que aparece no print de foco logo após a navegação por Tab (provável animação de saída), e leitor de tela real (NVDA/VoiceOver).

## 6. Gates (`pnpm --dir frontend …`, após todas as correções)

| Gate | Resultado |
| --- | --- |
| `typecheck` (`tsc --noEmit`) | exit 0 |
| `lint` (`eslint .`) | exit 0, saída vazia (nenhum aviso nem erro) |
| `format:check` (`prettier --check .`) | "All matched files use Prettier code style!" |
| `test` (`vitest run`) | 27 arquivos, **278 testes passaram** (antes das correções: 274) |
| `build` (`next build`, modo mock) | exit 0, 9 rotas estáticas (10 páginas geradas) |

Observação: `frontend/.next` agora contém um build de produção em modo **mock**. O `.env.local` do dono está em `api`; recompile antes de usar `next start` com o backend.

## 7. Índice de capturas (`docs/reports/refinamento-ui-ux/qa/`, 42 arquivos)

Padrão do nome: `<tela>-<largura>-<tema>.png`.

- **Login:** `login-1440-light`, `login-1440-dark`, `login-375-light`
- **Dashboard:** `dashboard-1440-light`, `dashboard-1440-dark`, `dashboard-768-dark`, `dashboard-375-light`, `dashboard-375-dark`
- **Prospecção:** `prospeccao-1440-light`, `prospeccao-1440-dark`, `prospeccao-375-light`, `prospeccao-375-dark`
- **CRM:**
  - `crm-1440-light`, `crm-1440-dark`, `crm-1024-light`, `crm-375-light`, `crm-375-dark`
  - `crm-tabela-1440-light`, `crm-tabela-375-light`, `crm-oportunidades-1440-dark`
  - `crm-drawer-1440-light`, `crm-vazio-1440-light`
- **Conversas:**
  - `conversas-1440-light`, `conversas-1440-dark`, `conversas-375-light`, `conversas-375-dark`
  - `conversas-chat-1024-light`, `conversas-chat-768-dark`, `conversas-chat-375-light`, `conversas-optout-1440-light`
- **Agente IA:** `agente-1440-light`, `agente-1440-dark`, `agente-768-dark`, `agente-375-light`, `agente-375-dark`, `agente-simulacoes-1440-dark`
- **Studio:** `studio-1440-light`, `studio-1440-dark`, `studio-375-light`
- **Foco:** `foco-1440-light`, `foco-1440-dark`, `foco-periodo-1440-light`

Os prints dos agentes anteriores continuam em `docs/reports/refinamento-ui-ux/*.png`.
