# Fase 1.3 — Auditoria visual do frontend (Agente A)

Data: 2026-11-18 · Stack em Docker (`frontend` em build de produção `next-server`, modo `api`; backend em `NODE_ENV=development`, Places **simulada** porque `GOOGLE_PLACES_API_KEY` está vazia dentro do container, `MESSAGING_PROVIDER=simulated`).
Escopo: /login, /dashboard, /prospeccao, /conversas, /crm, /agente, /studio em 375, 768 e 1280 px, tema claro e escuro, com os dados fictícios da organização dev.

## Resumo

- Nenhuma tela tem overflow horizontal: `scrollWidth - clientWidth = 0` nas 7 rotas, nas 3 larguras e nos 2 temas.
- Nenhuma falha de contraste AA. A medição foi automática, por texto: cor composta sobre o fundo efetivo. O menor contraste encontrado foi 4,79:1, no horário da conversa no tema escuro. O texto dos botões primários fica em 4,96:1.
- Cada tela tem um único `h1`. A navegação lateral é idêntica em todas as telas e tem o link "Pular para o conteúdo".
- **Corrigido:** 6 problemas P1 e 5 problemas P2 (abaixo).
- **Integrado:** `GET /v1/messaging/status` e `score_is_provisional`.

## Problemas encontrados → corrigidos

| # | Sev. | Problema | Correção |
|---|------|----------|----------|
| 1 | P1 (honestidade + uso) | **Prospecção escondia todos os resultados no modo api** ("Resultados ocultos sem o mapa Google"), mesmo quando as empresas vinham da Places **simulada** (`place_id` `sim_*`, nomes "(fictícia)"). Essas empresas não são conteúdo do Google. Nada na tela dizia "simulado", e os textos falavam em "chamadas pagas" e "chamada(s) usada(s)". | O bloqueio continua para dado real e sai quando todos os candidatos são `sim_*`. Entraram um aviso único "**Places simulada:** as empresas desta busca são fictícias…" e o status "N chamada(s) simulada(s), sem custo". A estimativa agora diz que a execução não chama o Google e não tem custo. No painel da empresa, Proveniência mostra "Places simulada (empresa fictícia)" e o botão diz "Buscar detalhes (1 chamada simulada)" com o texto "sem custo". Arquivos: `frontend/src/ui/pages/Prospeccao/ProspeccaoPage.tsx`, `frontend/src/features/prospeccao/components/search-panel.tsx`, `frontend/src/features/prospeccao/components/company-panel.tsx`, `frontend/src/features/prospeccao/lib/display.ts` (`isSimulatedPlace`). |
| 2 | P1 (a11y) | **Foco perdido ao fechar diálogos e gavetas abertos por estado.** Afetava a busca global (⌘K), a gaveta do lead no CRM, o histórico comercial, o painel da empresa na Prospecção e o Agente IA em Conversas. Ao fechar com Esc, o foco ia para o `<body>`, porque o Radix só devolve o foco a um `<DialogTrigger>`. | Correção única nos wrappers `frontend/src/components/ui/dialog.tsx` (hook `useReturnFocus`) e `frontend/src/components/ui/sheet.tsx`. Eles guardam quem abriu e devolvem o foco a esse elemento. O `onCloseAutoFocus` de quem chama é respeitado, como no Agente IA, que manda o foco para o campo de resposta. Teste refeito: em 8 diálogos o foco fica preso enquanto aberto, Esc fecha e o foco volta ao botão de origem. |
| 3 | P1 (uso) | **Login com senha errada dizia "Sua sessão expirou. Entre novamente."** O 401 caía na mensagem padrão de `describeError`. | Agora mostra "E-mail ou senha incorretos." Arquivo: `frontend/src/ui/pages/Login/LoginPage.tsx`. Teste novo: `LoginPage.test.tsx`. |
| 4 | P1 (estado) | **Funcionalidade sem rota aparecia como erro.** "Atividades recentes" (Dashboard) e "Última regressão" (Agente IA) apareciam como alerta vermelho "Não foi possível carregar", com o jargão "openapi.backend.v1.yaml… Tech Lead" e um botão "Tentar novamente" inútil. Além disso, o skeleton ficava 1 s na tela por causa de um retry automático do 501 local. | `ErrorState` mostra um estado neutro "Ainda não disponível" para `ROUTE_NOT_IN_CONTRACT`. O texto agora é "X ainda não está disponível nesta versão." Sem retry para esse código. Arquivos: `frontend/src/components/app/states.tsx`, `frontend/src/lib/api/pending.ts`, `frontend/src/components/app/providers.tsx`. A transição Dashboard/Agente caiu de **~1020 ms para 13–39 ms** até a tela estabilizar. |
| 5 | P1 (contrato) | Conversas não mostrava o estado real do canal. | Novo painel "Canal WhatsApp" (detalhes na seção Contratos). |
| 6 | P1 (contrato) | O score sem Place Details aparecia como definitivo ("0"). | Rótulo "provisório" (detalhes na seção Contratos). |
| 7 | P2 | Os avatares mostravam "O(", "B(", "S(": `initials()` pegava o "(" de "(fictício)". | `frontend/src/lib/format.ts` ignora palavras que não começam por letra ou dígito. Teste em `eligibility.test.ts`. |
| 8 | P2 | O nicho aparecia como "point of interest" no CRM e na Prospecção (tipo genérico da Places). | `nicheLabel` ignora `point_of_interest`/`establishment` e mostra "Sem categoria". Arquivo: `frontend/src/features/prospeccao/lib/display.ts`. |
| 9 | P2 (honestidade) | No Kanban do CRM e na lista de Conversas, o nome era truncado ("Barbearia E…"), o que escondia o sufixo "(fictícia)". O texto "Sem responsável" também era cortado ("Sem …"). | O nome quebra linha em vez de truncar e o rodapé do card faz wrap. Arquivos: `frontend/src/ui/pages/CRM/sections/Kanban.tsx`, `frontend/src/ui/pages/Conversas/sections/ConversationList.tsx`. |
| 10 | P2 (a11y) | O popover de Notificações (`role=dialog`) não tinha nome acessível. | `aria-label="Notificações"` em `frontend/src/components/app/notifications.tsx`. |
| 11 | P2 (honestidade) | A Proveniência no painel da empresa só reconhecia como fictício o prefixo de mock `ficticio-`. | Agora reconhece também `sim_` (item 1). |

## Contratos consumidos

### `GET /v1/messaging/status`

- **Onde:** botão "Canal WhatsApp: simulado" no cabeçalho de Conversas (`PageHeader.actions`). Ele abre um popover somente leitura com Provedor, Conexão (os 8 estados do enum com rótulo em pt-BR), Envio real (Habilitado/Desabilitado) e Verificado em.
- **"Conectar WhatsApp":** usa `aria-disabled` em vez de `disabled`, para continuar focável. Tem `aria-describedby` apontando para o texto visível "Conectar um número real exige aprovação explícita do responsável e configuração no servidor. O pareamento não é feito por esta tela." Nenhuma UI de pareamento funciona.
- **Estados:**
  - 404 vira `null`, e o painel diz "O servidor ainda não informa o estado do canal". Não inventa estado.
  - Outros erros aparecem com `describeError`.
  - Durante o carregamento, o botão mostra "verificando…".
  - O mock devolve `simulated / not_applicable / false`.
- **Arquivos:**
  - `frontend/src/features/conversas/api/conversas.ts` (`getMessagingStatus`)
  - `frontend/src/features/conversas/hooks/use-conversas.ts` (`useMessagingStatus`)
  - `frontend/src/ui/pages/Conversas/sections/ChannelStatus.tsx`
  - `frontend/src/lib/api/contracts.ts` (`MessagingStatus`)
- **Testes:**
  - `messaging-status.test.ts`: 404→null, 200, 500→erro.
  - `ConversasPage.test.tsx`: painel com o canal simulado e o botão indisponível com descrição.
- **Verificado ao vivo:** a rota passou de 404 no início da auditoria para 200 `{"provider":"simulated","connection":"not_applicable","real_sending_enabled":false,…}` no fim.

### `LeadCandidate.score_is_provisional`

- **Regra:** `isScoreProvisional(c) = c.score_is_provisional === true || c.details == null` (`frontend/src/features/prospeccao/lib/display.ts`).
- **Tabela da Prospecção:** `ScoreBadge` com `provisional` mostra "0 provisório ⓘ". O nome acessível é "Score 0 de 100, provisório. Ver detalhamento" e a dica explica que avaliações, nota, fotos e telefone ainda não foram consultados (`frontend/src/components/app/score-badge.tsx`, `frontend/src/ui/pages/Prospeccao/sections/columns.tsx`).
- **Painel lateral:** caixa "**Score provisório.** …" acima do detalhamento (`company-panel.tsx`).

## Medições

**Carga completa** (Performance API, 1280 px, localhost, build de produção, cache quente). LCP medido por `PerformanceObserver` com `buffered: true`:

| Rota | TTFB | FCP | LCP | DCL |
|---|---|---|---|---|
| /dashboard | 8 ms | 132 ms | 132 ms | 36 ms |
| /prospeccao | 5 ms | 96 ms | 96 ms | 30 ms |
| /conversas | 7 ms | 100 ms | 100 ms | 66 ms |
| /crm | 8 ms | 68 ms | 68 ms | 35 ms |
| /agente | 9 ms | 80 ms | 80 ms | 47 ms |
| /studio | 6 ms | 56 ms | 56 ms | 36 ms |

**Transição client-side** pela navegação lateral: do clique até o novo `h1` / até sumir o skeleton (`role=status` "Carregando"). Medida depois das correções.

| Destino | 1ª visita | 2ª visita (cache) |
|---|---|---|
| Prospecção | 71 / 177 ms | 67 / 68 ms |
| Conversas | 22 / 72 ms | 18 / 21 ms |
| CRM | 22 / 41 ms | 17 / 17 ms |
| Agente IA | 21 / 39 ms (antes: 1027 ms) | 14 / 17 ms (antes: 1023 ms) |
| Studio | 24 / 47 ms | 18 / 18 ms |
| Dashboard | 28 / 33 ms (antes: 1020 ms) | 9 / 13 ms (antes: 1021 ms) |

**APIs** (Resource Timing): de 19 a 115 ms por chamada; a mais lenta é `/v1/analytics/summary`.

**Teclado e diálogos.** Testados: busca, lead do CRM, histórico, Agente IA, Canal WhatsApp, painel da empresa, notificações e menu móvel. Em todos, o foco fica preso enquanto aberto, Esc fecha e o foco volta ao botão de origem. A ordem de Tab é: pular para o conteúdo → logo → navegação → busca → notificações → tema → conta → conteúdo.

**Login.** Sem overflow em 375, 768 e 1280 px, claro e escuro. O logo troca de variante no tema escuro. Erros de campo vêm com `aria-describedby`, e o erro do servidor vem com `role=alert`.

## Honestidade das integrações simuladas: estado atual

| Onde | Como aparece |
|---|---|
| Prospecção | Aviso "Places simulada" e status "chamada(s) simulada(s), sem custo". Estimativa e painel dizem "sem chamar o Google e sem custo". Nomes com "(fictícia)". |
| Mapa | "Mapa indisponível — chave não configurada" (placeholder honesto). |
| Conversas | Pill "Canal simulado" na conversa, selo "Simulada" em cada mensagem e painel "Canal WhatsApp: simulado" com envio real desabilitado. |
| Organização/usuário | "Owner Dev (fictício)" e "Organização Dev (fictícia)" vêm do backend. |
| CRM | Nomes completos com "(fictícia)" no Kanban. |

## Ainda em aberto (não corrigido)

1. **Pedido de contrato (para quem cuida de `docs/contracts`):** expor a origem simulada de forma explícita, por exemplo `simulated: boolean` em `ProspectingEstimate`, `ProspectingRun` ou `LeadCandidate`, ou um `source: simulated_places`. Hoje o frontend deduz pelo prefixo `sim_` do `place_id`, marcado com `shortcut:` em `display.ts`. Por isso:
   - a mensagem da estimativa só fica correta depois que já existe uma execução carregada;
   - numa primeira busca sem histórico, ela ainda diz "chamadas pagas".
2. **`cityOf`:** com endereço fictício no formato "Rua …, 100 - Centro, contagem", a cidade sai "Não informada". O formato difere do de produção, que é "… - Cidade - UF".
3. **Funil do Dashboard:** o rótulo da última faixa trunca em 1280 px ("Fechados (33,3…").
4. **Placeholder do mapa:** o texto ainda cita variáveis de ambiente (`NEXT_PUBLIC_GOOGLE_MAPS_*`). É útil em desenvolvimento, mas é jargão se aparecer para o usuário final.
5. **Tabela da Prospecção:** o nome é truncado em `max-w-56`, então "(fictícia)" pode ser cortado na célula. O aviso "Places simulada" cobre a tela inteira e o painel mostra o nome completo.
6. **Contraste:** a medição é aproximada. Não avalia texto sobre gradiente/imagem nem estados de hover/focus. Não houve teste com leitor de tela real.
7. **Rebuild:** `docker compose … up -d --build --wait frontend` também recriou o `backend`, porque é dependência do serviço. Nas próximas rodadas, usar `--no-deps`.

## Gates

- `pnpm --dir frontend typecheck` ✅
- `pnpm --dir frontend lint` ✅
- `pnpm --dir frontend test` ✅ (17 arquivos, 157 testes)
- `pnpm --dir frontend build` ✅ (Next 16.4.6, 10 rotas estáticas)

## Capturas (`docs/reports/fase-1.3/screens/`)

Tema claro, 1280×900, logado, dados reais da API, salvo indicação contrária.

- `login-desktop.png`
- `dashboard-desktop.png`
- `prospeccao-desktop.png`
- `prospeccao-painel-empresa.png`: painel lateral com o score provisório e a proveniência simulada.
- `prospeccao-mobile.png`: 375 px.
- `conversas-desktop.png`
- `conversas-canal-whatsapp.png`: popover de status do canal.
- `conversas-mobile.png`: 375 px.
- `crm-desktop.png`
- `crm-dark.png`
- `agente-desktop.png`
- `studio-desktop.png`
