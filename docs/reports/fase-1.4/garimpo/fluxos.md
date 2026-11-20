# Garimpo → Fareja.AI: fluxos da Prospecção com a fonte `maps_scraper`

> Fase 1.4, 2026-11-19. Frontend da nova fonte de prospecção `maps_scraper` (FR-PROS-008), ou seja, a coleta automatizada do Google Maps feita por um serviço local que usa o motor do Garimpo / google-maps-scraper-kit (MIT).
> **Decisão do dono (Victor, 2026-11-19):** o risco dos termos do Google foi assumido. Por isso a tela deixa a origem explícita e mostra a contenção de volume.
> Referência estudada (só leitura): `Templates/garimpo/web/` (`index.html`, `app.js`, `app.css`). Nenhum código ou visual foi copiado; trouxemos só os fluxos.

## 1. Fluxo do usuário no Garimpo

```mermaid
flowchart LR
  A[Nova caçada<br/>termos + cidade] --> B{Modo de varredura}
  B -->|Cidade inteira| C[Alcance por termo]
  B -->|Bairro a bairro| C
  C --> D[Toggles<br/>E-mails & redes · Ler avaliações]
  D --> E[INICIAR VARREDURA]
  E --> F[Radar: barra de etapas<br/>Mapa → Avaliações → Sites & redes → Pronto]
  F --> G[Pinos chegando no mapa<br/>cor por temperatura]
  F --> H[Feed Ao vivo]
  G --> I[Lead em destaque / Top 5]
  G --> J[Clique no pino → gaveta do lead]
  J --> K[Contato: WhatsApp com pitch, e-mail, redes]
  J --> L[Diagnóstico com IA em nuvem]
  K --> M[Fila de disparo automático]
  E --> N[Histórico de caçadas]
```

## 2. Como ficou no Fareja

```mermaid
flowchart TD
  S0[Abrir /prospeccao] -->|GET /v1/prospecting/source| S1{source}
  S1 -->|maps_scraper| S2[Aviso fixo de termos<br/>+ opções da coleta + cota]
  S1 -->|google_places / openstreetmap| S9[Fluxo anterior, sem mudanças]
  S2 --> S3[Nichos rápidos · modo · toggles]
  S3 -->|POST /v1/prospecting/estimates<br/>mode, enrich_contacts, read_reviews| S4[Estimativa: fonte, custo, modo,<br/>etapas extras, cota]
  S4 -->|429 SCRAPER_DAILY_LIMIT / SCRAPER_INTERVAL<br/>409 SCRAPER_BUSY · 503 SCRAPER_BLOCKED<br/>422 NEIGHBORHOOD_MODE_DISABLED · 503 SCRAPER_UNAVAILABLE| E1[Mensagem clara, nada executado]
  S4 -->|Confirmar · POST /v1/prospecting/searches| S5[Execução QUEUED]
  S5 -->|GET /searches/:id a cada 2 s| S6[Andamento: etapas + % + Ao vivo]
  S5 -->|GET /searches/:id/candidates a cada 3 s| S7[Pinos por temperatura chegando<br/>+ Leads no mapa + Lead em destaque]
  S7 -->|clique no pino ou na lista| S8[Painel da empresa — Sheet]
  S8 -->|POST /searches/:id/import| CRM[Mover para CRM]
  S8 --> LNK[Links Conversas · Campanhas]
  S6 -->|COMPLETED| S10[Relê lista final + cota; KPIs e tabela completa]
  H[Caçadas · GET /v1/prospecting/searches] -->|reabrir| S6
```

| Passo no Garimpo | No Fareja (tela / estado) | Rota da API |
|---|---|---|
| Nova caçada | `SearchPanel` com `ScraperOptions` quando `source = maps_scraper` | `GET /v1/prospecting/source` |
| Sugestões de termo | Chips "Nichos rápidos · Ticket mais alto" (`lib/niches.ts`): 8 visíveis e "Ver todos (22)" | — |
| Cidade inteira / Bairro a bairro | `ToggleGroup`; bairro desabilitado, com explicação, quando `neighborhood_mode_enabled = false` | `mode` na estimativa |
| E-mails & redes / Ler avaliações | Checkboxes desligados por padrão, com a observação "deixam a busca mais lenta" | `enrich_contacts`, `read_reviews` |
| (não existia) | Linha da cota ao lado do botão ("3 de 5 buscas restantes hoje · próxima às 11:30"); aviso só quando bloqueia (atualizado em 2026-11-19; o cartão "Cota da coleta" saiu) | `scraper_quota` |
| INICIAR VARREDURA | "Buscar empresas": estimativa e execução no mesmo clique (fonte sem custo), com a mesma chave de idempotência; Google pago ainda pede "Confirmar e executar" | `POST /estimates`, `POST /searches` |
| Barra de etapas | "Andamento da caçada": quatro etapas (concluída / em andamento / a seguir / não pedida / interrompida), barra com `aria-valuenow` e % | `progress.stage/percent/places` |
| Feed Ao vivo | Lista `role="log"` com `aria-live="off"`; uma região `role="status"` só anuncia troca de etapa e fim | `progress.log` |
| Pinos que chegam | Leaflet com pinos por temperatura: Quente = círculo laranja, Morno = quadrado dourado, Frio = círculo tracejado. A legenda conta por rótulo | `GET .../candidates` com polling |
| Clique no pino | Abre o `Sheet` com o `CompanyPanel` | — |
| Gaveta do lead | Categoria, nota/avaliações, telefone/WhatsApp, site (próprio / só rede social / sem site), redes, e-mails, horário, link do Maps, temperatura + score com motivos (`score-site-v1`) e lacunas | `details`, `extras`, `score_breakdown`, `temperature` |
| Top 5 ↔ mapa | "Leads no mapa": lista ranqueada (quente primeiro, maior score). Foco/hover destaca o pino, clique abre o painel e o item escolhido fica marcado | — |
| Lead em destaque | Melhor lead **novo** da caçada | — |
| Lista de caçadas | "Caçadas" com status, cidade, contagem e data; reabrir troca mapa, lista e andamento | `GET /v1/prospecting/searches` (`request`) |
| Filtros por temperatura/tags | Filtros "Temperatura" e "Site" (sem site / só rede social / com site) somados a Cidade, Nicho e Ordenar | — |

## 3. O que foi trazido, adaptado e deixado de fora

**Trazido:** nichos rápidos, os dois modos de varredura, os toggles opcionais, as etapas com percentual, o registro ao vivo, os pinos chegando durante a coleta, a temperatura, o lead em destaque, a lista ranqueada ligada ao mapa, o histórico e os filtros.

**Adaptado:**
- **Temperatura nunca só por cor** (DESIGN §1). O Garimpo usava só cor e tamanho do pino; aqui cada pino tem forma própria, legenda e selo com ícone na lista e no painel. O nome acessível vem de um texto `sr-only` dentro do pino (ex.: "Sorriso Pleno Odontologia — Quente, score 80"), já que `alt` só vale para ícone `<img>`; o nome coletado é escapado antes de entrar no HTML do `divIcon`.
- **Acessibilidade.** Os pinos do Leaflet são botões focáveis por teclado (`keyboard`). Os ícones são reaproveitados, então o polling não recria o elemento e o foco não se perde: conferido no Playwright com 3 → 5 linhas no registro. A lista "Leads no mapa" é a alternativa acessível ao mapa. O feed não lê linha a linha.
- **Contenção de volume visível**, que o Garimpo não tinha: cota diária, intervalo mínimo, uma busca por vez, bloqueio após captcha e bairro a bairro desligado por padrão.
- **Contato só pelo fluxo do Fareja.** Telefone e e-mails aparecem como texto, sem `wa.me` nem `mailto` com abordagem pronta. "Conversas" e "Campanha" são só links para `/conversas` e `/campanhas`. A rota `/campanhas` foi criada por outro agente durante este trabalho; antes disso o botão ficava desabilitado. "Mover para CRM" usa a importação existente, com deduplicação global.
- **Mapa.** Em `maps_scraper` é sempre Leaflet + tiles OSM, mesmo com chave do Google, e traz o aviso "dados do Google Maps (coleta não oficial)". O enquadramento acontece uma vez por caçada, e de novo ao terminar, para não brigar com o zoom do usuário.
- **Estimativa antes de executar**, como nas outras fontes, sem custo de API.

**Deixado de fora (decisão do dono):**
- **Sonar e envio de mensagens.** Fila de disparo automático, ritmo, horários e "Prospectar em lote" violariam a política de aprovação e consentimento (invariantes do CLAUDE.md).
- **WhatsApp do Garimpo** (Go WhatsApp / Evolution). O canal do Fareja é o gateway próprio, sob política de envio.
- **IA em nuvem e diag_ai** ("Personalizar com Claude", diagnóstico gerado). LLM em nuvem é proibido no Fareja (ADR-05); a IA do produto é só Ollama local + txtai.
- **Atualização por `git pull` e publicação por `rsync`** das páginas de diagnóstico: fora do produto.
- **Também não vieram:** funil kanban próprio (o CRM do Fareja cumpre o papel), "Blindagem" de clientes, exportação CSV, som ao achar lead quente e "copiar links".

## 4. Cenário de demonstração (mock)

Para ativar: `NEXT_PUBLIC_DATA_SOURCE=mock NEXT_PUBLIC_MOCK_PROSPECTING_SOURCE=maps_scraper`. As variáveis entram **no build**, então use `next build` e depois `next start`. Sem a segunda variável, o mock da Places continua igual.

- **Arquivo:** `frontend/src/features/prospeccao/mocks/maps-scraper.ts`.
- **Histórico:** uma caçada pronta em Contagem e uma bloqueada pelo Google.
- **Nova caçada:** avança a cada consulta (fila → mapa em 5 passos → avaliações → sites & redes → pronto) e revela as empresas aos poucos.
- **Cota:** 3 de 5 buscas e intervalo de 10 min. A cota é consumida e as travas devolvem os mesmos códigos de erro do servidor.
- **Dados:** todas as empresas, telefones, e-mails e redes são fictícios (`.exemplo`).

## 5. Prints

O "antes" é o mock padrão e o "depois" é o cenário `maps_scraper`. Todos foram tirados com `next start -p 3260`, nos temas claro e escuro, em 1440 px e 375 px. Em todos o scroll horizontal medido foi 0.

| Arquivo | Conteúdo |
|---|---|
| `antes-{1440,375}-{light,dark}.png` | Prospecção antes da mudança |
| `depois-{1440,375}-{light,dark}.png` | Abertura: aviso, opções, cota, caçada reaberta com pinos por temperatura |
| `depois-*-ao-vivo.png` | Coleta em andamento: etapas, %, registro ao vivo, pinos chegando |
| `depois-*-pronto.png` | Caçada concluída: lead em destaque, lista, histórico, filtros, tabela |
| `depois-*-painel.png` | Painel aberto pelo clique no pino |

**Observação:** nos prints de página inteira em 1440 px a barra lateral fixa aparece deslocada. É um artefato da captura, que já aparecia nos prints de fases anteriores.

## 6. Pendências

- **PENDENTE:** CHANGELOG, matriz de rastreabilidade (FR-PROS-008, SCR-010) e `docs/contracts/` são do Tech Lead. Este trabalho não os altera.
- **PENDENTE:** o fluxo real (`DATA_SOURCE=api`) não foi exercitado contra o backend `maps_scraper`.
