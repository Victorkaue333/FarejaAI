# Fase 1.3 — Google Places: prontidão sem chamada real

> 2026-11-18 · Agent B. Pesquisa feita **hoje** só em páginas oficiais (developers.google.com e cloud.google.com). Todas as leituras foram feitas por WebFetch, que entrega um **resumo** da página, não o HTML bruto. Por isso a procedência de cada fonte vem marcada:
>
> - **(conferido)**: lido diretamente por mim; os números de preço vêm da linha da tabela que o WebFetch reproduziu.
> - **(página)**: lido por um subagente de pesquisa a partir do resumo; confirme as citações na página antes de decisão jurídica.
> - **(trecho de busca)**: só apareceu no resumo da busca, porque as páginas de termos vêm truncadas no WebFetch. Nenhum número de seção dos termos é citado.
>
> Nenhum número foi inventado: o que não foi confirmado aparece como **desconhecido**.

## 0. Incidente: chave no `.env` e 2 chamadas reais

O `.env` local ganhou um `GOOGLE_PLACES_API_KEY` com valor, editado às 09:53 (-03), antes desta sessão. O backend escolhia o cliente real só pela presença da chave. No teste ponta a ponta das 13:18:56Z, a execução `911976c6…` fez **2 requisições reais**, `searchText` de geocodificação e `searchText` de busca. As duas voltaram **403 "The caller does not have permission"**: a chave não tem a API habilitada ou está restrita.

- Não há outra execução real no banco de dev (consulta em `prospecting.search_runs`).
- Se 403 é cobrado: **desconhecido**, não confirmado na documentação. É provável que não seja.
- **Limite da verificação:** o banco só registra execuções de busca. Um Place Details feito por outro agente enquanto a chave estava ativa (09:53 → 13:20 -03, só com o processo iniciado depois da edição do `.env`) e que falhou não deixaria rastro. **O dono da chave deve conferir as métricas de requisição da chave no Cloud Console** (APIs e serviços → Places API (New) → Métricas).

**Correção aplicada:** a Places real agora exige **chave E `PLACES_REAL_CALLS_ENABLED=true`**. Só a chave mantém o cliente simulado e gera o log `places_key_ignored`. O código está em `placesClientFor` (`backend/src/modules/prospecting/prospecting.module.ts`), com teste. Os containers backend e worker foram reconstruídos e o log mostra `places_client mode=simulated`.

O `docker/compose.yml` (fora do meu escopo) **não repassa** `PLACES_REAL_CALLS_ENABLED`, então a trava fica ligada mesmo que alguém a defina no `.env`. Para habilitar a Places real é preciso acrescentar a variável ao compose (§7).

## 1. Field mask → SKU

Fonte: <https://developers.google.com/maps/documentation/places/web-service/data-fields> (página). A cobrança é feita pelo **SKU mais alto entre os campos pedidos**: "You are then billed at the highest SKU applicable to your request" (<https://developers.google.com/maps/documentation/places/web-service/usage-and-billing>, página).

| Campo | Text Search (New) | Place Details (New) |
|---|---|---|
| `id`, `attributions` | Essentials IDs Only | Essentials IDs Only |
| `nextPageToken` | Essentials IDs Only | — |
| `displayName`, `businessStatus` | Pro | Pro |
| `formattedAddress`, `location`, `types` | Pro | Essentials |
| `photos` | Pro | Essentials IDs Only |
| `websiteUri`, `nationalPhoneNumber`, `rating`, `userRatingCount` | Enterprise | Enterprise |

### Masks do código, auditadas

| Etapa | Mask (`places.client.ts`) | SKU | Dá para baratear? |
|---|---|---|---|
| Geocodificação da cidade | `places.location` | **Text Search Pro** (1 requisição por busca) | Só trocando de API (Geocoding), o que exige habilitar outro produto. Mantido. |
| Busca (mapa e lista) | `places.id, displayName, formattedAddress, location, types, businessStatus, nextPageToken` | **Text Search Pro** | Não. Nome, endereço e posição são o mínimo para mapa e lista e já são Pro. Nada Enterprise entra na busca (teste `places.client.spec.ts`). |
| Place Details sob demanda | `id, displayName, formattedAddress, location, types, businessStatus, websiteUri, nationalPhoneNumber, rating, userRatingCount, photos` | **Place Details Enterprise** | Não. Site, telefone, nota e avaliações já são Enterprise. Os campos Essentials/Pro entram sem custo extra e agora **renovam** o conteúdo da busca (refetch). |

Outros pontos confirmados:

- `pageSize` vai de 1 a 20.
- "Text Search (New) returns a maximum of 60 results across all pages" (<https://developers.google.com/maps/documentation/places/web-service/text-search>, página). Por isso a grade usa no máximo 3 páginas por ponto.
- **Desconhecido:** se cada página (`pageToken`) é cobrada como requisição separada. É o pressuposto do código e da estimativa, que fica conservadora.
- **Desconhecido:** se requisições com erro (403, 429, 5xx) são cobradas.

## 2. Preços e franquia (USD por 1.000 requisições)

Fonte: <https://developers.google.com/maps/billing-and-pricing/pricing>, sem data de atualização visível. As linhas **Text Search Pro** (SKU 4FDA-34B1-A910), **Place Details Enterprise** (SKU 2D9A-3DE0-3766) e as duas **Essentials IDs Only** (franquia Unlimited, sem preço) estão **(conferido)**. As demais estão **(página)**.

| SKU | Franquia mensal gratuita | 0–100 mil | 100–500 mil | 500 mil–1 mi | 1–5 mi | 5 mi+ |
|---|---|---|---|---|---|---|
| Text Search Essentials (IDs Only) | ilimitada | — | — | — | — | — |
| **Text Search Pro** | 5.000 | **32,00** | 25,60 | 19,20 | 9,60 | 2,40 |
| Text Search Enterprise | 1.000 | 35,00 | 28,00 | 21,00 | 10,50 | 2,63 |
| Place Details Essentials | 10.000 | 5,00 | 4,00 | 3,00 | 1,50 | 0,38 |
| Place Details Pro | 5.000 | 17,00 | 13,60 | 10,20 | 5,10 | 1,28 |
| **Place Details Enterprise** | 1.000 | **20,00** | 16,00 | 12,00 | 6,00 | 1,51 |

**Desconhecido:**

- preço específico para o Brasil (a página é global e tem lista separada só para a Índia);
- conversão para BRL.

Confirmado: o Place Details Essentials IDs Only (SKU 5C36-E272-E88F) tem franquia "Unlimited" e não tem preço listado **(conferido)**. Isso bate com a renovação de `place_id` "at no charge" (<https://developers.google.com/maps/documentation/places/web-service/place-id>, página).

### Custo de buscas típicas

Faixa 0–100 mil, **antes** da franquia gratuita. Uma busca padrão é Text Search Pro a US$ 0,032 por requisição; um Place Details sai a US$ 0,020.

| Cenário | Requisições | Custo |
|---|---|---|
| Padrão atual (`PROSPECTING_MAX_CALLS_PER_SEARCH=7`): 1 geocode + 6 páginas | 7 Text Search Pro | US$ 0,224 |
| 1 cidade, raio 3 km, 7 pontos × 1 página | 1 + 7 = 8 | US$ 0,256 |
| 7 pontos × até 3 páginas, no teto do contrato (`max_calls` ≤ 21) | 21 (1 + 20 páginas) | **US$ 0,672** |
| Teórico 1 + 7 × 3 (fora do contrato) | 22 | US$ 0,704 |
| Place Details de 10 candidatos escolhidos | 10 Place Details Enterprise | US$ 0,20 |
| Busca de 8 requisições + 10 details | 8 + 10 | US$ 0,456 |

A franquia mensal cobre cerca de 5.000 / 21 ≈ **238 buscas completas** e **1.000 Place Details**, antes de qualquer cobrança.

### Matemática da estimativa, revisada

`calls_planned × preço do SKU de busca / 1000`, com a tabela `app_settings.places_price_table`.

- A geocodificação **entra** no total (é 1 requisição Pro).
- Páginas que não existem não são feitas, então o real fica ≤ estimado.
- A estimativa **não** desconta a franquia gratuita (conservadora).
- A estimativa **não** inclui Place Details, que são sob demanda e controlados pelo teto diário e pelo orçamento.
- Retentativas de 5xx ou rede (até 3 requisições por chamada reservada) **não** são contadas. Se a Google cobrar requisição com erro, o gasto real pode passar da estimativa. Fica como ponto em aberto.

**Achado:** o padrão `PROSPECTING_MAX_CALLS_PER_SEARCH=7` não cobre nem a 1ª página dos 7 pontos, que exigiria 8 requisições. Sugiro padrão **8** no `.env.example` e em `docs/ENVIRONMENT.md`, que não são do meu escopo.

## 3. Atribuição e exibição

Fonte: <https://developers.google.com/maps/documentation/places/web-service/policies> (página).

- "Attribution should take the form of the Google Maps logo whenever possible." O texto "Google Maps" sem alteração é aceito quando falta espaço.
- "Don't remove included attribution regardless of where it is displayed."
- Fotos e avaliações exigem crédito do autor e link para o Google Maps. Hoje não exibimos nenhuma das duas; usamos só a contagem de fotos.
- Sobre um mapa Google que já mostra a atribuição, não é preciso repeti-la.
- **Uso com mapa que não é do Google é proibido.** Os Service Specific Terms, seção "Places API (Legacy and New)", e os ToS §3.2.3(e) dizem "No use with a non-Google map" (<https://cloud.google.com/maps-platform/terms/maps-service-terms>, <https://cloud.google.com/maps-platform/terms>, **trecho de busca**).
- **EEA:** nos termos EEA a cláusula de mapa não Google foi removida, mas o conteúdo da Places não pode ser exibido com nenhum mapa (<https://developers.google.com/maps/comms/eea/faq>, **trecho de busca**). Não se aplica a cliente com endereço de cobrança no Brasil.
- **Proposta de contrato** (não editei `docs/contracts`):
  - acrescentar `places.attributions` / `attributions` às masks, sem custo por ser IDs Only;
  - acrescentar `attributions` ao `LeadCandidate`;
  - a UI exibe o logo ou o texto "Google Maps" na lista sem mapa.

## 4. Armazenamento e cache

| Dado | Regra | Fonte |
|---|---|---|
| `place_id` | "You can therefore store place ID values indefinitely." Recomenda renovar IDs com mais de 12 meses (Place Details só com `id`, sem custo). `NOT_FOUND` = ID obsoleto. | policies (página); <https://developers.google.com/maps/documentation/places/web-service/place-id> (página) |
| lat/lng | cache "for up to 30 consecutive calendar days, after which you must delete the cached coordinates" | policies (página); SST "Places API (Legacy and New)" (trecho de busca) |
| Todo o resto (nome, endereço, tipos, situação, site, telefone, nota, avaliações, fotos) | Não pré-buscar, indexar, armazenar ou redistribuir fora dos Serviços. Não "copy and save business names, addresses, or user reviews". ToS §3.2.3 "No Caching" exceto o permitido nos SST. | policies (página); ToS (trecho de busca) |
| Padrão recomendado | guardar `place_id` e buscar detalhes frescos sob demanda | policies (página) |

**Leitura conservadora:** fora lat/lng (30 dias) e `place_id`, os termos **não dão prazo** para guardar o resto do conteúdo. Guardar o resultado de uma busca assíncrona por algumas horas, só para exibir ao usuário que a pediu, é uma necessidade operacional, **sem permissão explícita**. Fica para decisão jurídica (§8).

## 5. Política de dados implementada

Três classes de dado, cada uma com regra própria:

**(a) Conteúdo da Places: cache curto, nunca dado permanente do CRM**

- `PLACES_CONTENT_TTL_HOURS`: padrão **24 h**, máximo **720 h**. O teto é o único prazo explícito dos termos (lat/lng) e é imposto pelo schema de ambiente, que recusa 721.
- O prazo vale para `companies.expires_at` (campos da busca), `details_expires_at` (campos do details) e `lead_sources.expires_at`. Substitui o TTL genérico de 30 dias.
- **Exibição:** fora do prazo, as respostas já ocultavam o conteúdo (`candidateView` e `companyView`).
- **Retenção:** `ProspectingService.purgeExpiredPlacesContent()` roda no worker a cada 10 min (`ProspectingMaintenance`) e **apaga do banco**:
  - `display_name`, `formatted_address`, `latitude`, `longitude`, `types`, `business_status`;
  - `website_uri`, `national_phone_number`, `rating`, `user_rating_count`, `photo_count`;
  - as **cópias** desse conteúdo: os números do Google nos motivos de `score_breakdown`, trocados por "valor do Google expirado (retenção)" (os pontos ficam); `display_name` e `formatted_address` em `company_match_reviews.candidate_data`; e a chave nome+endereço em claro.
  - `normalized_phone` e `normalized_domain` de empresas **sem lead**.
- **Refetch:** `POST /v1/prospecting/candidates/{place_id}/details` (sales+, com teto diário e orçamento) busca de novo e agora renova **também** os campos da busca, com prazo novo. Uma nova busca que reencontra a empresa também renova. Nada é buscado automaticamente ao abrir uma tela, porque isso geraria custo disparado por um viewer.

**(b) Identificadores persistentes**

- `place_id`: nunca apagado.
- `normalized_name_address_key` passou a ser **SHA-256** de `nome|endereço` normalizados: serve só para igualdade e mantém a deduplicação de confiança baixa depois da retenção. O job converte chaves antigas em claro pela mesma fórmula, conferida por teste contra o SQL.
- Ponto em aberto: o hash é derivado de conteúdo da Places (§8).

**(c) Dados próprios do Fareja: nunca apagados pela retenção**

- **CRM:** lead, status, `stage_history`, notas, tags, oportunidades e propostas.
- **Prospecção:** `prospecting_status`, histórico em `search_run_results` e `audit_log`.
- **Sinais e score:**
  - sinais próprios (`has_website`, `website_is_social_only`, `has_phone`, `website_reachable`, `website_checked_at`);
  - `score`, `rules_version` e as regras/pontos do score (métrica derivada; o candidato mostra `score_is_provisional=true` quando o details venceu);
  - `*_fetched_at` (metadado, usado na contagem do teto diário).
- **Contatos:** supressões (`contact_suppressions`) e contato da conversa (`conversations.contact_address`).
- **Telefone e domínio normalizados de empresa com lead:** são usados no opt-out por telefone, na abertura de conversa, no roteamento de mensagem recebida e na deduplicação de empresa já trabalhada. **Ponto jurídico em aberto (§8).**

**Outra cópia, fora do job:** o cache de idempotência (Redis, `common/idempotency.ts`) guarda o corpo da resposta de `POST …/details`, com nome, telefone e nota, por **24 h** (TTL fixo de 24 h para as respostas guardadas). Com o TTL padrão de 24 h os dois prazos coincidem. Se `PLACES_CONTENT_TTL_HOURS` for reduzido, a cópia no Redis dura mais que o conteúdo no banco. Ponto em aberto: limitar esse TTL ao de `PLACES_CONTENT_TTL_HOURS` nas rotas de details.

A cobertura está em `test/prospecting.int.ts` › "política de dados da Places (retenção)". O teste verifica:

- apagamento por campo;
- CRM intacto (nota, tags, histórico, status, score);
- idempotência;
- deduplicação por `place_id` e por hash depois da retenção;
- refetch que restaura o conteúdo;
- TTL de 24 h e recusa de 721 h.

Impacto para o frontend:

- Depois de 24 h, lead e CRM mostram `company.display_name = null` até alguém atualizar.
- **Sugestão:** um botão "Atualizar dados do Google" no detalhe do lead, que chama o endpoint de details.
- Para usar nome confirmado pelo vendedor como dado próprio do CRM, é preciso schema novo e decisão jurídica.

## 6. Limites e orçamento configuráveis

| Limite | Onde | Padrão |
|---|---|---|
| Chamadas por busca | `PROSPECTING_MAX_CALLS_PER_SEARCH` (ambiente) e `app_settings.max_calls_per_search` (org); vale o menor | 7 |
| Resultados por busca | **novo** `PROSPECTING_MAX_RESULTS_PER_SEARCH` (1–420), aplicado antes de gastar mais páginas | 80 |
| Chamadas por dia, por org (busca + details) | `PROSPECTING_DAILY_CALL_LIMIT` e `app_settings.daily_call_limit`; vale o menor | 50 |
| **Orçamento diário em dinheiro, por org (novo)** | `app_settings.places_price_table.daily_budget`, na moeda da tabela | sem orçamento |

- Exemplo de tabela: `{"currency":"USD","per_1000":{"Text Search Pro":32,"Place Details Enterprise":20},"daily_budget":5}`, mais `places_price_table_version`.
- **Contagem de details corrigida:** usava `details_fetched_at`, que contava 1 por empresa por dia. Agora conta pela auditoria `prospecting.details_fetched`, 1 por chamada.
- O orçamento vale na reserva atômica de cada chamada de busca, no `confirm` e no details.
- Com `daily_budget` definido e sem preço de algum dos dois SKUs, o sistema **bloqueia** (fail closed).
- `daily_budget_remaining_calls` da estimativa passa a ser o menor entre o teto de chamadas e o que cabe no orçamento.
- Ainda não há rota para editar `app_settings`; hoje é via SQL ou seed.

## 7. Como habilitar a Places real (passo a passo manual)

1. Google Cloud: projeto com conta de faturamento. Habilite **somente "Places API (New)"**.
2. **Chave de servidor** (backend e worker):
   - restrição de aplicação **por endereço IP**, com o IP de saída do servidor ("Server-side applications relying on API keys are best secured through IP address restrictions", <https://developers.google.com/maps/api-security-best-practices>, página);
   - restrição de API: só Places API (New).
3. **Chave de navegador** (frontend, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`), separada:
   - restrição por **HTTP referrer** do domínio (mesma página);
   - restrição de API: só **Maps JavaScript API**;
   - nunca reutilizar a chave de servidor.
4. **Cotas:** Console → Google Maps Platform → **Quotas**. Defina teto por minuto e por dia para Text Search e Place Details, por exemplo dia = `PROSPECTING_DAILY_CALL_LIMIT` × nº de organizações. Fonte: "The rate limit per minute is per API method per project", usage-and-billing (página).
5. **Alertas de orçamento:** Cloud Billing → Budgets & alerts, com alertas em 50/90/100%. Alertas **não** bloqueiam gasto; o teto real são as cotas do passo 4 e os tetos do Fareja. Esta página não foi lida nesta sessão.
6. Variáveis:
   - `GOOGLE_PLACES_API_KEY=<chave de servidor>`
   - **`PLACES_REAL_CALLS_ENABLED=true`**
   - `PLACES_CONTENT_TTL_HOURS` (padrão 24)
   - `PROSPECTING_MAX_CALLS_PER_SEARCH`, `PROSPECTING_DAILY_CALL_LIMIT`, `PROSPECTING_MAX_RESULTS_PER_SEARCH`
   - **Pendente fora do meu escopo:** acrescentar `PLACES_REAL_CALLS_ENABLED` e `PLACES_CONTENT_TTL_HOURS` em `docker/compose.yml` (backend e worker), `.env.example` e `docs/ENVIRONMENT.md`.
7. Organização: grave `places_price_table` (com `daily_budget`) e `places_price_table_version` em `core.app_settings`.
8. Primeiro teste: `max_calls=1`. Confira `calls_made`, o log `places_client mode=real` e o painel de faturamento antes de liberar.

A chave hoje no `.env` recebe 403. Ela não deve ser habilitada sem revisar os passos 1 a 5.

## 8. Pontos em aberto (jurídico / produto)

1. **Guardar nome, endereço e outros dados não coordenados por até 24 h.** Os termos não dão prazo; a leitura conservadora é não guardar nada além de `place_id` e lat/lng. Decidir o TTL (pode ser reduzido para 1 h) ou exibir só durante a sessão.
2. **Telefone e domínio normalizados de empresa com lead, guardados sem prazo.** Alternativa: telefone confirmado pelo vendedor como dado próprio do CRM, o que exige schema e tela.
3. **Hash nome+endereço guardado sem prazo** (impressão digital derivada).
4. Não confirmado na documentação:
   - se requisição com erro é cobrada;
   - se cada página é cobrada;
   - preço no Brasil;
   - texto integral dos SST e ToS (a página vem truncada).
5. Renovação de `place_id` com mais de 12 meses (gratuita, segundo a Google) não implementada.
6. `attributions` fora das masks e do contrato (§3).
7. ADR-04 (`docs/DECISIONS.md`) e FR-COMP-003 (`docs/spec/rastreabilidade.md`: "Job remove ou recarrega campos vencidos; prazo exato PENDENTE") continuam com o **prazo PENDENTE**. O job agora existe (T-COMP-003 coberto pelo teste de retenção). Atualizar o ADR-04 com esta política depende da decisão de Victor e Jhonata; não editei.
8. Cache de idempotência dos details (24 h no Redis) fora do job de retenção (§5).
