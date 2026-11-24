# Revisão de design das telas — 2026-11-24

> Passada pelas 9 telas do app com o ambiente real do Victor (frontend 3100, dados reais da Nascora Technology), feita com o Impeccable. Capturas em 1440×900 e 390×844, temas escuro e claro, depois de a rede assentar. Escopo combinado com o Victor: visual e UX; o texto só muda quando está errado, confuso ou com jargão técnico. Fluxo e regra de negócio não mudam.

**Legenda.** P0 quebra o uso ou mostra erro. P1 atrapalha uma tarefa comum. P2 é polimento. **Corrigido** = mudado nesta revisão. **Só registro** = precisa de decisão do Victor ou fica fora do escopo.

## Achados transversais

| # | Sev. | Achado | Situação |
|---|---|---|---|
| T1 | P0 | **Nomes dos leads somem depois de 24 h.** `PLACES_CONTENT_TTL_HOURS=24` (padrão em `backend/src/config/env.ts`) apaga o conteúdo do Google. Hoje os 6 leads do CRM, a lista de Prospecção e a conversa aparecem como "Empresa sem identificação (dados da Google expiraram)" ou "Não informada". Isso esvazia CRM, Conversas e Dashboard. | Só registro: prazo de retenção é decisão de compliance (FR-COMP-003). Opções: subir o TTL (máx. 720 h na validação), ou promover nome/telefone a dado próprio quando o lead entra no CRM (como já foi feito com o telefone digitado). |
| T2 | P0 | **Erro de hidratação** ("1 Issue" do Next) no Agente IA: o botão "Enviar documento" sai desabilitado do servidor e habilitado no cliente, porque a seção hidrata depois de a sessão chegar. | Corrigido em `useSession` (`frontend/src/features/auth/hooks/use-session.ts`); a mesma causa derrubava Configurações → Perfil. |
| T3 | P1 | **Cartões de indicador desalinhados**: o escopo ("agora", "últimos 7 dias") fica ao lado do título em uns cartões e embaixo em outros, então os números caem em alturas diferentes (Dashboard, CRM). | Ver seção do componente `KpiCard`. |
| T4 | — | **WhatsApp com sessão encerrada** (selo em Conversas). | Só registro: parear de novo em Configurações → WhatsApp. |
| T5 | P2 | Item ativo da barra lateral usa uma barra na lateral esquerda. É identidade atual; não foi mexido. | Só registro. |

## Por tela

### Dashboard

| Sev. | Achado | Situação |
|---|---|---|
| P1 | Escopo dos KPIs em posição variável (T3). | ver T3 |
| P2 | Funil repete "Nenhuma entrada nesta etapa no período" em 8 linhas seguidas; o ruído esconde a única etapa com dado. | ver correções |
| P2 | "Desempenho no período" estica até a altura do funil e deixa ~250 px vazios abaixo do gráfico. | ver correções |

### Prospecção

| Sev. | Achado | Situação |
|---|---|---|
| P0 | Lista e "Lead em destaque" sem nome nem categoria (T1). | Só registro |
| P2 | O aviso de fonte (Google Maps não oficial) aparece duas vezes: faixa no topo e rodapé do cartão de busca. No celular ocupa quase uma tela. | Só registro: texto de compliance. |

### Campanhas

| Sev. | Achado | Situação |
|---|---|---|
| P2 | Celular: o botão "Nova campanha" espremia título e descrição do cartão numa coluna estreita (vem do `SectionCard`, comum a todas as telas). | Corrigido |

No estado vazio, o resto não teve achados. Rascunhos, follow-ups e o editor de campanha **não foram vistos** (não há campanha; criar uma grava no banco real).

### Conversas

| Sev. | Achado | Situação |
|---|---|---|
| P2 | Placeholder da busca cortado ("Pesquisar ou começar uma nova c…") na coluna de 320 px. | ver correções |
| — | Conversa aberta (ChatPanel) **não foi vista**: abrir marca como lida no banco real. `ChatPanel.tsx` já tinha alterações não commitadas antes desta revisão e não foi tocado. | Não revisado visualmente |

### CRM

| Sev. | Achado | Situação |
|---|---|---|
| P1 | Escopo dos KPIs em posição variável (T3). | ver T3 |
| P1 | Celular: o seletor de período quebra "Personalizado" para uma segunda linha fora da caixa; os seletores Status e Tag ficam estreitos. | ver correções |
| P2 | Cartão do kanban: o nome de fallback (T1) ocupa 4 linhas em cada cartão. | ver correções (limite de linhas, texto inteiro no `title`) |

### Documentos

Sem achados no estado vazio.

### Agente IA

| Sev. | Achado | Situação |
|---|---|---|
| P0 | Erro de hidratação (T2). | Corrigido |
| P2 | "Não informado" (embedding) em fonte monoespaçada: mono é para código e identificador, não para ausência de valor. | ver correções |

### Studio (Pós-MVP)

| Sev. | Achado | Situação |
|---|---|---|
| P2 | As três miniaturas de template são idênticas; parecem placeholder. | Só registro: depende de arte real dos templates. |

### Configurações

| Sev. | Achado | Situação |
|---|---|---|
| P0 | Erro de hidratação em Perfil: esqueleto no servidor, formulário no cliente (mesma causa de T2). | Corrigido |
| P2 | Celular: as abas rolam na horizontal sem sinal de que há mais ("Catálogo comercial" cortado). | Não corrigido (ver abaixo) |

### Login

Em desenvolvimento o login entra direto (dono dev), então a tela **não foi vista**.

## Cobertura

Visto: chegada das 9 rotas em 1440 px no tema escuro e em 390 px (Prospecção, CRM, Conversas, Configurações, Dashboard, Campanhas, Documentos, Agente IA e Studio). No claro: Dashboard, CRM, Conversas e Agente IA em 1440 px. Também as abas internas do Agente IA (Modelos, Base de conhecimento, Playbook, Simulações), de Configurações (Empresa, Catálogo, Marca, WhatsApp, Alertas) e do CRM (Tabela, Oportunidades), em 1440 px.
**Não visto** (gravaria no banco real ou exige estado que não existe): gaveta do lead, diálogos, conversa aberta, editor de campanha, Login.

## Correções aplicadas

| Achado | Mudança | Arquivo |
|---|---|---|
| T2 + Configurações | Erro de hidratação. A causa era a mesma no Agente IA (botão "Enviar documento") e em Configurações → Perfil (esqueleto no servidor, formulário no cliente). `useSession` agora devolve "sessão ainda não lida" até a seção hidratar. Conferido recarregando as 9 rotas: nenhuma mostra mais o "1 Issue". A verificação cobre só a página de entrada de cada rota, num navegador limpo. No navegador do Victor o selo ainda apareceu em Prospecção e numa conversa aberta, e o texto desse aviso ainda falta. | `frontend/src/features/auth/hooks/use-session.ts` |
| T3 | Escopo sempre abaixo do rótulo e número preso ao pé do cartão; a fileira alinha mesmo com cartão sem escopo ou com rótulo em 2 linhas. | `frontend/src/components/app/kpi-card.tsx` |
| Dashboard, funil | Etapa sem entrada mostra só a seta; a frase fica para leitor de tela. | `frontend/src/components/app/charts/funnel-chart.tsx` |
| CRM, celular | Status e Tag dividem a linha (`flex-1`, largura fixa a partir de `sm`); seletor de período com menos espaço interno no celular. | `frontend/src/ui/pages/CRM/CRMPage.tsx`, `frontend/src/features/dashboard/components/period-picker.tsx` |
| CRM, kanban | Nome limitado a 2 linhas, com o texto inteiro no `title` (o nome acessível do botão não muda). | `frontend/src/ui/pages/CRM/sections/Kanban.tsx` |
| Conversas | Placeholder "Buscar ou iniciar conversa" (cabe na coluna; mesmo sentido). | `frontend/src/ui/pages/Conversas/sections/ConversationList.tsx` |
| Campanhas, celular (e todo cartão de seção com ação) | Cabeçalho do `SectionCard` quebra linha: o título reserva 14rem e a ação desce quando não cabe. No desktop nada muda. | `frontend/src/components/app/section-card.tsx` |
| Agente IA | Mono só no identificador do modelo; "Não informado" em texto comum. Texto de Simulações: "cria os cenários críticos padrão". | `frontend/src/ui/pages/AgenteIA/sections/overview.tsx`, `simulations.tsx` |

**Tentado e desfeito:** alinhar "Desempenho no período" pelo topo (`items-start`) tirava o vão de dentro do cartão, mas abria um buraco ao lado do funil. Voltou ao normal. Para resolver de verdade, o gráfico teria que crescer até a altura do funil, ou o funil teria que ficar mais baixo.

**Não corrigido (P2):** as abas de Configurações rolam na horizontal no celular, e a aba cortada na borda já sinaliza que há mais. Depois de clicar numa aba, o Playwright mostrou o anel de foco em volta dela (vem do foco programático em `ConfiguracoesPage.tsx`); vale conferir num navegador de verdade.

**Verificação:** eslint e `tsc --noEmit` limpos nos arquivos tocados; suíte completa do frontend (vitest, 66 arquivos, 623 testes) passando; Prettier conferido; detector do Impeccable sem achados; telas recapturadas em 1440 e 390 px nos dois temas.
