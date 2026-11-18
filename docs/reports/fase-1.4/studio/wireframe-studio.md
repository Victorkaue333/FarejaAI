# Studio do Fareja.AI — wireframe do editor de site (proposta)

> Fase 1.4, documentação de design (2026-11-18). Base: HEAD `99dd382` com a árvore de trabalho atual.
> **Status: PROPOSTA.** Nada aqui está implementado nem aprovado. O editor é **FR-STUDIO-001 (Pós-MVP)**
> e depende da **ADR-11 (Proposta)**; hoje só existe FR-STUDIO-002 (associar oportunidade ganha a um
> template, sem editor). IDs novos de requisito e de tela abaixo são sugestões para o Tech Lead registrar
> na matriz ([`docs/spec/rastreabilidade.md`](../../../spec/rastreabilidade.md)); este documento não altera
> contrato, schema, código nem telas.

Pedido do dono (palavras dele): *"escolher qual foi o lead, aí a gente monta alguma coisa com base nesse
lead, com informações; eu dou mais informação de copy e tudo mais. Entrar como se fosse um estúdio mesmo.
O site no meio, as páginas de edição na esquerda e na direita."*

Referência visual: captura da tela atual desejada (biblioteca/projeto) — branco de verdade, verde/turquesa
da marca, cards suaves, KPIs, biblioteca por nicho, painel "Projeto selecionado", preview.

---

## 0. O que existe hoje (com evidência) e conflitos encontrados

| Item | Estado no repositório | Evidência |
|---|---|---|
| Rotas | `GET /v1/studio/templates?niche=`, `GET /v1/studio/projects` (cursor), `POST /v1/studio/projects` (Idempotency-Key, 201/409) | `docs/contracts/openapi.backend.v1.yaml:686-720`, `backend/src/modules/studio/studio.module.ts` |
| Regra de criação | só oportunidade `WON` (senão 409 `OPPORTUNITY_NOT_WON`); um projeto por oportunidade (409 `PROJECT_ALREADY_EXISTS` + único no banco) | `studio.module.ts:73-94`, `schema.prisma` `ClientSite @@unique([organizationId, opportunityId])` |
| Tabelas | `studio.template_catalog` (slug, name, license, preview_url, is_active) e `studio.client_sites` (opportunity_id, template_id, company_name, status) | `database/prisma/schema.prisma:1507-1545` |
| Status do projeto | `ClientSiteStatus`: `DRAFT`, `IN_PROGRESS`, `DELIVERED`, `CANCELLED` (UI: Rascunho, Em produção, Entregue, Cancelado) | `schema.prisma:453`, `frontend/src/ui/pages/Studio/sections/shared.tsx` |
| Templates padrão | 3 próprios: institucional-basico, cardapio-digital, servicos-locais (`license: proprietary-fareja`) | `backend/src/modules/studio/default-templates.ts` |
| Tela | SCR-040: KPIs por status, biblioteca, painel "Projeto selecionado", lista de projetos | `frontend/src/ui/pages/Studio/**` |
| RBAC | guard: GET = `viewer`; mutação = `sales`; exceções com `@MinRole('admin')` | `backend/src/modules/auth/auth.guard.ts:38-41` |
| Catálogo comercial | `core.app_settings.service_catalog` (v2 com `revision`), `GET/PUT /v1/settings/commercial-catalog` (PUT só admin) | `backend/src/modules/settings/commercial-catalog.module.ts`, `commercial-guardrails.ts:51-80` |
| Upload | não existe rota de upload; nenhum limite de corpo configurado (vale o padrão do body-parser do Express, 100 kB — não verificado em execução) | busca por `multer`/`FileInterceptor`/`limit` em `backend/src` sem resultado |

**Conflitos registrados (não resolvidos aqui):**

- **C1 — Nome do projeto copia a Google sem prazo.** `POST /v1/studio/projects` grava `client_sites.company_name`
  a partir de `companies.display_name` quando ainda no prazo (`studio.module.ts:101-106`) e guarda para sempre.
  Já está como pendência S2 no relatório da Fase 1.3 (§6.3, linha "Nome no projeto do Studio"). Este desenho
  propõe a correção em §3.4.
- **C2 — `CommercialCatalog` é o catálogo da agência, não do cliente.** Ele lista o que o usuário do Fareja vende
  (site, tráfego, catálogo digital...), com `price_text` e `lead_time_text` da agência. Os serviços e preços do
  cliente final (ex.: "corte R$ 40" da barbearia) **não estão em lugar nenhum** hoje. Validar a copy do site do
  cliente contra esse catálogo rejeitaria os preços do cliente e aceitaria os da agência. Ver §3.6.
- **C3 — Template no front × back.** O front espera `niche`, `description`, `pages`, `palette` e
  `license: OWN|LICENSED` (`frontend/src/lib/api/provisional.ts:158-168`); o back devolve `license` livre
  (`proprietary-fareja`), sem nicho (filtro `niche` faz busca por slug/nome — `shortcut` em `studio.module.ts:39`).
- **C4 — KPIs da referência × enum.** A referência mostra "Briefings pendentes / Estruturas prontas / Em
  personalização"; o enum tem `DRAFT/IN_PROGRESS/DELIVERED` e o painel anuncia "Status: Briefing pendente"
  para um projeto `DRAFT` rotulado "Rascunho" (`project-panel.tsx`). "Estruturas prontas" não tem status. Ver §5.3.
- **C5 — Studio ligado só por oportunidade (B4 da Fase 1.3).** O dono fala em "escolher o lead", mas o vínculo é
  `client_sites.opportunity_id`. O seletor (tela b) lista leads e resolve para a oportunidade.

---

## 1. Fluxo ponta a ponta

### 1.1 Regra atual e proposta

Hoje: **só oportunidade `WON` cria projeto** (409 `OPPORTUNITY_NOT_WON`). Etapas de oportunidade:
`INTERESTED → PROPOSAL → NEGOTIATION → WON | LOST`.

| Opção | O que muda | Prós | Contras |
|---|---|---|---|
| A. Manter só WON | nada | zero risco; trabalho só para cliente pago | vendedor não consegue mostrar uma maquete na negociação |
| **B. Maquete na negociação (recomendada)** | oportunidade em `PROPOSAL` ou `NEGOTIATION` cria projeto em status novo `MOCKUP`; ao virar `WON`, o **mesmo** projeto passa a `DRAFT`; se virar `LOST`, passa a `CANCELLED` | ajuda a fechar a venda; mantém 1 projeto por oportunidade; não muda o funil | trabalho perdido em vendas que não fecham; maquete não exporta nem publica (marca d'água "Maquete") |
| C. A partir de qualquer lead, sem oportunidade | cria oportunidade implícita | menos cliques | quebra o funil e o CRM; rejeitada |

Recomendação: **B**, com `MOCKUP` sem exportação, com marca d'água no preview e com limite configurável de
maquetes abertas por vendedor. **Decisão do dono** (§5.4, D1). A regra atual continua valendo até lá.

### 1.2 Diagrama

Linhas cheias = fluxo atual/aprovado. Linhas tracejadas = proposta (opção B e editor Pós-MVP).

```mermaid
flowchart TD
    A["Home do Studio (SCR-040)"] --> B["Seletor de lead / oportunidade (SCR-041 proposta)"]
    B --> C{"Etapa da oportunidade"}
    C -- "WON (regra atual)" --> T["Escolher template por nicho"]
    C -. "PROPOSAL ou NEGOTIATION (opção B, proposta)" .-> TM["Escolher template - projeto MOCKUP"]
    C -- "INTERESTED ou LOST" --> X["Bloqueado: mensagem com o motivo e link para o CRM"]
    B -- "lead sem oportunidade" --> Y["Estado vazio: criar oportunidade no CRM"]
    T --> P["POST /v1/studio/projects (existe) - status DRAFT"]
    TM -.-> PM["Projeto MOCKUP (proposto)"]
    PM -. "oportunidade vira WON" .-> P
    PM -. "oportunidade vira LOST" .-> K["CANCELLED"]
    P -.-> BR["Briefing guiado (SCR-042 proposta): empresa, serviços, público, tom, copy, imagens, contato"]
    PM -.-> BR
    F["Fontes: CRM, nome confirmado, contato do canal, catálogo da agência, texto do vendedor"] -.-> BR
    G["Google Places no prazo: só sugestão na tela, nunca gravada"] -. "leitura" .-> BR
    BR -.-> ED["Editor 3 colunas (SCR-043 proposta)"]
    ED -.-> IA["Painel de copy com IA local (SCR-044 proposta) - IA sugere, humano aceita"]
    IA -.-> ED
    ED -.-> RV["Revisão (SCR-045 proposta): checklist de dados, SEO, acessibilidade, origem dos campos"]
    RV -. "ajustes" .-> ED
    RV -.-> PUB["Publicar / exportar - FORA DO ESCOPO, botão desabilitado (SCR-046)"]
```

Mapa de telas sugerido (reservadas SCR-040 a SCR-046 em `rastreabilidade.md:105`):

| Tela | Conteúdo | Wireframe |
|---|---|---|
| SCR-040 | Home do Studio (já existe, evolui) | 2.a |
| SCR-041 | Seletor de lead/oportunidade | 2.b |
| SCR-042 | Briefing guiado | 2.c |
| SCR-043 | Editor 3 colunas | 2.d |
| SCR-044 | Painel de copy com IA (gaveta dentro do editor) | 2.e |
| SCR-045 | Revisão antes de entregar | 2.d (estado "revisão") |
| SCR-046 | Publicação/exportação (placeholder desabilitado) | 2.d (barra superior) |

---

## 2. Wireframes

Convenções: `[ texto ]` = botão; `[campo___]` = entrada; `[x]`/`[ ]` = marcado/não; `[v]` = concluído;
`(texto)` = link ou ação secundária; `[!]` = alerta; `[*]` = selecionado; `[ic]` = ícone. Cores e tipografia
seguem o Design System da marca (ADR-10): fundo branco de verdade, verde/turquesa como cor primária, cards com
borda suave, como na referência.

**Etiquetas de origem** (aparecem ao lado de cada campo vindo do lead; definidas em §3):

| Etiqueta | Origem | Pode ser salvo no site? |
|---|---|---|
| `[CRM]` | dado próprio do CRM (oportunidade, valor, notas, sinal "tem site") | sim |
| `[CONF]` | nome confirmado por humano (`leads.confirmed_name`) | sim (ver D3 sobre nome vindo da Google) |
| `[CANAL]` | informado pelo próprio cliente na conversa (`conversations.contact_name`; número só depois que ele respondeu) | sim |
| `[VEND]` | digitado pelo vendedor | sim |
| `[CAT]` | serviço do catálogo comercial da agência (`CommercialCatalog`) escolhido pelo vendedor como escopo vendido | só como dado interno; nunca no site |
| `[IA ok]` | sugestão da IA local aceita por humano (fica quem aceitou e quando) | sim |
| `[TPL]` | texto padrão do template (placeholder) | sim, mas a revisão bloqueia "pronto" enquanto existir |
| `[G 17h]` | Google Places ainda no prazo (expira em 17 h) | **não**: só leitura na tela, nunca persistido |

#### 2.a Home do Studio (SCR-040 evoluída) - desktop >= 1280 px

```text
+----------------------------------------------------------------------------------------------+
| Fareja.AI  Dashboard  Prospecção  Conversas  CRM  Agente  [Studio]   [Tema: Sistema v] (VA)  |
|----------------------------------------------------------------------------------------------|
| Studio                                                [ + Novo projeto a partir de um lead ] |
| Escolha o lead, monte o briefing e edite o site do cliente.                                  |
|                                                                                              |
| +----------------------------+ +----------------------------+ +----------------------------+ |
| | [ic] Briefings pendentes   | | [ic] Estruturas prontas    | | [ic] Em personalização     | |
| | 12                         | | 18                         | | 7                          | |
| | (Briefing pendente)        | | (Estrutura pronta)         | | (Em personalização)        | |
| | briefing < 100%            | | briefing ok, sem edição    | | editado no editor          | |
| +----------------------------+ +----------------------------+ +----------------------------+ |
| Maquetes abertas: 3 (só com a opção B)    Entregues: 4    Cancelados: 1         [ver todos]  |
|                                                                                              |
| +--------------------------------------------------------+ +-------------------------------+ |
| | Biblioteca de templates             [Mais recentes v]  | | Projeto selecionado           | |
| | Templates próprios da marca, por nicho                 | | Configure e abra o editor     | |
| | [Todos 28] [Barbearia 5] [Restaurante 6] [Clínica 5]   | |-------------------------------| |
| | [Loja 7] [Landing page 5]       Buscar: [__________]   | | [foto]  Dom Corte Barbearia   | |
| |                                                        | |         [CONF] nome do CRM    | |
| | +---------------+ +---------------+ +---------------+  | |         Template: Dom Corte   | |
| | | [ miniatura ] | | [ miniatura ] | | [ miniatura ] |  | |         (Trocar template)     | |
| | | [  do site  ] | | [  do site  ] | | [  do site  ] |  | | Lead/oport.: WON [ver CRM]    | |
| | | Dom Corte [x] | | Sabor Serra   | | VidaPlena     |  | | Nicho:  [Barbearia      v]    | |
| | | Barbearia     | | Restaurante   | | Clínica       |  | | Status: [Em personaliz. v]    | |
| | | Próprio v1.2  | | Próprio v1.0  | | Próprio v1.1  |  | | Paleta: [#][#][#][#][#] Edit  | |
| | | (Ver) (Usar)  | | (Ver) (Usar)  | | (Ver) (Usar)  |  | | Domínio: domcorte.com.br      | |
| | +---------------+ +---------------+ +---------------+  | |   (Registrar) desabilitado    | |
| | ... mais 25 templates (rolagem / paginação)            | | Páginas: Início  Serviços     | |
| | Sem templates de terceiros: Framer/Envato só como      | |   Sobre  Contato (+ página)   | |
| | referência visual; nenhum código copiado (ADR-11).     | | Briefing: 7/7    Versão: 12   | |
| +--------------------------------------------------------+ |-------------------------------| |
|                                                            | Checklist de SEO     4 de 5   | |
|                                                            | [x] título e descrição        | |
|                                                            | [x] palavra-chave principal   | |
|                                                            | [x] URLs amigáveis            | |
|                                                            | [x] imagens com texto alt     | |
|                                                            | [ ] sitemap e indexação       | |
|                                                            |     (publicação: fora)        | |
|                                                            |-------------------------------| |
|                                                            | Origem: 9 próprios, 0 Google  | |
|                                                            |         1 campo a confirmar   | |
|                                                            | [ Abrir no editor ]  (prim.)  | |
|                                                            | [ Abrir preview ]             | |
|                                                            +-------------------------------+ |
|                                                                                              |
| +------------------------------------------------------------------------------------------+ |
| | Preview do template selecionado              [Desktop] [Tablet] [Celular]                | |
| | +--------------------------------------------------------------------------------------+ | |
| | | ( ) ( ) ( )   domcorte.com.br (preview interno, sem publicar)       [abrir]          | | |
| | |--------------------------------------------------------------------------------------| | |
| | | Dom Corte            Início   Serviços   Sobre   Contato   [Agende seu horário]      | | |
| | |                                                                                      | | |
| | | BARBEARIA DOM CORTE                      [TPL] texto do template até o briefing      | | |
| | | Estilo, cuidado e experiência completa.                                              | | |
| | | [Agende seu horário]                                                                 | | |
| | +--------------------------------------------------------------------------------------+ | |
| +------------------------------------------------------------------------------------------+ |
| +------------------------------------------------------------------------------------------+ |
| | Projetos (lista existente, cursor)                           Filtro: [Todos v]           | |
| | Empresa               Template     Status               Atualizado   Ação                | |
| | Dom Corte Barbearia   Dom Corte    Em personalização    há 2 h       [Abrir]             | |
| | Nome a confirmar      Serviços     Briefing pendente    ontem        [Abrir]             | |
| | Sabor da Serra        Sabor Serra  Maquete (opção B)    há 3 dias    [Abrir]             | |
| +------------------------------------------------------------------------------------------+ |
+----------------------------------------------------------------------------------------------+
```

#### 2.b Seletor de lead/oportunidade (SCR-041 proposta) - página ou modal largo

```text
+----------------------------------------------------------------------------------------------+
| Novo projeto   (1) Escolher lead  >  2 Template  >  3 Briefing  >  4 Editor                  |
|----------------------------------------------------------------------------------------------|
| Buscar: [ nome confirmado, contato, telefone, nicho, cidade ______ ]   [Buscar]              |
| Etapa: [x] Ganha  [ ] Negociação  [ ] Proposta (opção B)    Responsável: [Eu v]              |
| Filtros: [Nicho v] [Sem projeto] [Com conversa] [Nome a confirmar]   Ordem: [Recentes v]     |
|                                                                                              |
| +----------------------------------------------------+ +-----------------------------------+ |
| | Dom Corte Barbearia            [CONF]       WON    | | Dados disponíveis do lead         | |
| | Oportunidade: Site institucional       [CRM]       | | Dom Corte Barbearia               | |
| | Contato: Carlos (WhatsApp) [CANAL] respondeu       | |-----------------------------------| |
| | Responsável: Ana        Projeto: nenhum            | | Campo     Valor           Origem  | |
| |                               [ Selecionar ]       | | Nome      Dom Corte Barb. [CONF]  | |
| +----------------------------------------------------+ | Contato   Carlos          [CANAL] | |
| +----------------------------------------------------+ | WhatsApp  11 9xxxx-1234   [CANAL] | |
| | Empresa sem identificação           NEGOTIATION    | | Endereço  Rua das Fl...   [G 17h] | |
| | (dados da Google expiraram)   Nome a confirmar     | | Tem site  não (checagem)  [CRM]   | |
| | Contato: Barbearia do Zé [CANAL] respondeu         | | Nicho     Barbearia       [VEND]  | |
| | [ Confirmar nome no CRM ]  [ Maquete (opção B) ]   | | Vendido   Site instit.    [CAT]   | |
| +----------------------------------------------------+ | Valor     R$ 2.400,00     [CRM]   | |
| +----------------------------------------------------+ | Notas     3 notas         [CRM]   | |
| | Sabor da Serra  [G 6h] efêmero      INTERESTED     | | Conversa  18 mensagens    [CANAL] | |
| | Bloqueado: etapa INTERESTED não cria projeto.      | | Avaliação Google: não exibida     | |
| | [ Abrir no CRM ]                                   | |-----------------------------------| |
| +----------------------------------------------------+ | [G 17h] = Google no prazo: só     | |
| +----------------------------------------------------+ | sugestão na tela; nunca vai para  | |
| | Pet Feliz  [CONF]            Lead sem oportunidade | | o site nem é salvo. Expira em     | |
| | Crie a oportunidade no CRM para usar o Studio.     | | 17 h. Sem reconsulta paga.        | |
| | [ Criar oportunidade no CRM ]                      | |                                   | |
| +----------------------------------------------------+ | [ Continuar: escolher template ]  | |
|                                                        +-----------------------------------+ |
| 42 leads com oportunidade | 3 sem oportunidade (ocultos; [mostrar])    < 1 2 3 >             |
+----------------------------------------------------------------------------------------------+
```

#### 2.c Briefing guiado (SCR-042 proposta) - etapa "Serviços"

```text
+----------------------------------------------------------------------------------------------+
| Novo projeto   1 Lead  >  2 Template  >  (3) Briefing  >  4 Editor                           |
|----------------------------------------------------------------------------------------------|
| +----------------------+ +-----------------------------------------------------------------+ |
| | Briefing             | | Etapa 2 de 7 - Serviços do cliente                              | |
| | Dom Corte Barbearia  | | O que o cliente oferece? Vira a página Serviços.                | |
| | 7 etapas, ~10 min    | |-----------------------------------------------------------------| |
| |----------------------| | Escopo vendido (catálogo da agência)                 [CAT]      | |
| | [v] 1 Empresa        | |   [Site institucional v]  prazo interno: 15 dias úteis          | |
| | [>] 2 Serviços       | |   Vendedor escolhe no catálogo; não aparece no site.            | |
| | [ ] 3 Público        | |-----------------------------------------------------------------| |
| | [ ] 4 Tom de voz     | | Serviços do cliente                                  [VEND]     | |
| | [ ] 5 Copy           | |   Nome [Corte masculino ]  Preço [R$ 45,00]  Dur. [40 min]      | |
| | [ ] 6 Imagens        | |   Nome [Barba           ]  Preço [        ]  Dur. [30 min]      | |
| | [ ] 7 Contato        | |   [ + adicionar serviço ]                                       | |
| |----------------------| |   Preço é opcional e só digitado por humano. A IA nunca         | |
| | Progresso 1/7        | |   preenche preço, prazo, desconto ou "grátis".                  | |
| | Salvo há 5 s         | |-----------------------------------------------------------------| |
| |                      | | Sugestões para você decidir (não são salvas sozinhas)           | |
| | (Pular p/ editor)    | |   Nota do CRM: "quer destacar barba"   [CRM]   (Usar)           | |
| +----------------------+ |   Conversa: "fazemos pigmentação"    [CANAL]  (Usar)            | |
|                          |   [G 17h] tipo na Google: barbearia  (só leitura)               | |
|                          |-----------------------------------------------------------------| |
|                          | [ Voltar ]                     [ Salvar e continuar ]           | |
|                          +-----------------------------------------------------------------+ |
+----------------------------------------------------------------------------------------------+
```

#### 2.c.1 Detalhe da etapa "Empresa" - campo Nome e a sugestão da Google

```text
+--------------------------------------------------------------------+
| Nome da empresa no site *                                          |
| [ Dom Corte Barbearia                               ]  [CONF]      |
| Vem do nome confirmado no CRM. Alterar aqui não muda o CRM.        |
|                                                                    |
| Caso sem nome confirmado:                                          |
| [                                                   ]  [VEND]      |
|   Sugestão Google: "Dom Corte Barbearia e Estética" [G 17h]        |
|   Não há botão de copiar. Confirme com o cliente e digite,         |
|   ou [ Confirmar nome no CRM ] (fluxo NAME_REVIEW existente).      |
+--------------------------------------------------------------------+
```

#### 2.d Editor em 3 colunas (SCR-043 proposta) - desktop >= 1280 px

```text
+--------------------------------------------------------------------------------------------------+
| < Studio | Dom Corte Barbearia [Em personalização v]  (Desfazer) (Refazer)  Salvo 14:02 v12      |
| [Versões] [Preview] [Revisar] [Salvar]   [Publicar - indisponível]     Ctrl+S  Ctrl+Z  ?         |
|--------------------------------------------------------------------------------------------------|
| +------------------------+ +----------------------------------------+ +------------------------+ |
| | PÁGINAS           [+]  | | [Desktop] Tablet Celular  - 100% +     | | Hero  (página Início)  | |
| | > Início          (5)  | | +------------------------------------+ | | [Conteúdo] Estilo      | |
| |   Serviços        (3)  | | | Dom Corte  Início Serviços Contato | | |  SEO  Dados do lead    | |
| |   Sobre           (2)  | | |------------------------------------| | |------------------------| |
| |   Contato         (2)  | | | .. Hero (selecionado) ..........   | | | Título          [VEND] | |
| |------------------------| | | : Barbearia Dom Corte          :   | | | [Barbearia Dom Corte]  | |
| | SEÇÕES - Início        | | | : Corte e barba sem fila       :   | | | Subtítulo      [IA ok] | |
| | v Cabeçalho            | | | : [Agende pelo WhatsApp]       :   | | | [Corte e barba sem f]  | |
| |   > Hero          [*]  | | | :..............................:   | | | (Sugerir com IA)       | |
| |   > Destaques          | | | Destaques                          | | | Botão                  | |
| |   > Lista serviços     | | |   [ic] Corte    [ic] Barba         | | | [Agende pelo WhatsApp] | |
| |   > Depoimentos   [!]  | | | Serviços                           | | | Destino: WhatsApp      | |
| |   > Rodapé             | | |   Corte masculino .... R$ 45       | | |   +55 11 9...  [CANAL] | |
| | Alt+setas move         | | |   Barba ........ sob consulta      | | | Imagem de fundo        | |
| |------------------------| | | Depoimentos [!] vazio: só          | | | [foto-01.webp][Troca]  | |
| | BLOCOS  [busca____]    | | |   depoimento real do cliente       | | | Alt: [cadeira de bar]  | |
| | [Hero] [Texto]         | | +------------------------------------+ | |------------------------| |
| | [Lista de serviços]    | | Clique seleciona; duplo clique         | | Origem nesta seção:    | |
| | [Galeria] [Mapa]       | | edita o texto no lugar.                | | 2 VEND, 1 IA ok,       | |
| | [FAQ] [Horários]       | +----------------------------------------+ | 1 CANAL, 0 Google      | |
| | [Botão WhatsApp]       |                                            +------------------------+ |
| | [Equipe] [Contato]     |                                                                       |
| +------------------------+                                                                       |
+--------------------------------------------------------------------------------------------------+
```

#### 2.d.1 Abas do painel direito: Estilo, SEO, Dados do lead

```text
+-----------------------------+ +-----------------------------+ +-----------------------------+
| Estilo (seção / site)       | | SEO (página Início)         | | Dados do lead               |
|-----------------------------| |-----------------------------| |-----------------------------|
| Paleta do site              | | Título (até 60)   42/60     | | Nome    Dom Corte  [CONF]   |
| [#1F3A3D][#1AA39A][#E9B949] | | [Dom Corte | Barbearia  ]   | |         (Inserir)           |
| [#F2994A][#FBF7EF] (Edit)   | | Descrição (até 155) 118     | | Contato Carlos    [CANAL]   |
| Tipografia                  | | [Corte e barba com hora ]   | | WhatsApp 9xxxx  [CANAL]     |
| [Título: Sora      v]       | | URL: /           (fixo)     | |         (Inserir)           |
| [Texto:  Inter     v]       | | Palavra-chave principal     | | Serviços (2)      [VEND]    |
| Espaçamento [Médio v]       | | [barbearia em Pinheiros ]   | |         (Inserir lista)     |
| Cantos      [Suaves v]      | | Imagem de compartilh.       | | Endereço [G 17h]            |
| Contraste do texto:         | | [foto-01.webp]              | |   não inserível: peça ao    |
|   7,1:1  AA ok              | | Sitemap/indexação:          | |   cliente e digite          |
|   2,8:1  [!] botão claro    | |   na publicação (fora)      | | Notas do CRM (3)  [CRM]     |
| (Aplicar a todo o site)     | | Prévia no buscador [v]      | |         (Ver)               |
+-----------------------------+ +-----------------------------+ +-----------------------------+
```

#### 2.d.2 Estados do editor

```text
+---------------------------------------------+ +---------------------------------------------+
| ESTADO VAZIO (página sem seções)            | | CARREGANDO (aria-busy=true)                 |
|                                             | |                                             |
|   Esta página ainda não tem seções.         | |   [####  ####]  [##########]  [####]        |
|   [ Aplicar estrutura do template ]         | |   [####  ####]  [##########]  [####]        |
|   ou arraste um bloco da esquerda.          | |   Carregando projeto...                     |
+---------------------------------------------+ +---------------------------------------------+
+---------------------------------------------+ +---------------------------------------------+
| ERRO / CONFLITO                             | | SALVO                                       |
| Não foi possível salvar (sem conexão).      | | Barra: "Salvando..." -> "Salvo 14:02 v12"   |
| As alterações estão neste navegador.        | | (role=status, aria-live=polite)             |
| [ Tentar de novo ]     (role=alert)         | | Autosave a cada 10 s de inatividade         |
|---------------------------------------------| | ou ao trocar de página/seção.               |
| Outra pessoa salvou a versão 13.            | | Sair com pendência: "Há alterações          |
| [ Ver diferenças ]  [ Recarregar ]          | | não salvas. [Salvar] [Descartar]"           |
+---------------------------------------------+ +---------------------------------------------+
```

#### 2.d.3 Revisão (SCR-045 proposta)

```text
+----------------------------------------------------------------------------------------------+
| Revisar antes de entregar (SCR-045)                        [ Voltar ao editor ]              |
|----------------------------------------------------------------------------------------------|
| Dados e origem                                                                               |
|   [x] Nenhum valor da Google no projeto (origens: VEND 14, CONF 1, CANAL 2, CRM 3)           |
|   [x] Nome da empresa confirmado               [!] 1 depoimento sem autor -> [ir]            |
|   [x] Preços/prazos só digitados por humano (3 campos)          [ver campos]                 |
| Conteúdo                                                                                     |
|   [x] Nenhum texto [TPL] padrão restante      [ ] Página Sobre com 1 seção vazia             |
| SEO e acessibilidade                                                                         |
|   [x] Título e descrição em todas as páginas  [x] Texto alt em todas as imagens              |
|   [!] Contraste 2,8:1 no botão do Hero (mínimo AA 4,5:1)             [corrigir]              |
|----------------------------------------------------------------------------------------------|
| [ Marcar como pronto para entrega ]   [ Exportar / Publicar - indisponível (fora) ]          |
+----------------------------------------------------------------------------------------------+
```

#### 2.e Painel de copy com IA local (SCR-044 proposta) - gaveta sobre a coluna direita

```text
+------------------------------------------------------------+ +--------------------------+
| Sugerir copy - Hero / Subtítulo                     [x]    | | GERANDO                  |
| IA local (Ollama). Leva ~6 a 8 s. Só sugere; você decide.  | |   Gerando... 4 s         |
| Usa: briefing salvo (empresa, serviços, público, tom).     | |   [ Cancelar ]           |
| Não usa: dados da Google. Não escreve preço, prazo,        | |   (role=status)          |
| desconto nem "grátis".                                     | |--------------------------|
|------------------------------------------------------------| | IA INDISPONÍVEL          |
| Tom [Próximo v]   Tamanho [Curto v]     [ Gerar 3 opções ] | |   O motor local está     |
|------------------------------------------------------------| |   fora do ar ou ocupado  |
| Opção 1                                          [IA]      | |   (um modelo por vez).   |
| "Corte e barba com hora marcada, sem fila."                | |   Escreva manualmente;   |
| [ Aceitar ]  [ Editar e aceitar ]  [ Descartar ]           | |   nada se perde.         |
|                                                            | |   [ Tentar de novo ]     |
| Opção 2                                          [IA]      | |--------------------------|
| "Seu estilo cuidado por quem entende de barba."            | | SEM BASE                 |
| [ Aceitar ]  [ Editar e aceitar ]  [ Descartar ]           | |   Complete Empresa e     |
|                                                            | |   Serviços no briefing   |
| 1 opção retirada pelo validador:              [por quê v]  | |   para a IA sugerir.     |
|   DISCOUNT_OR_PROMO   "primeiro corte grátis"              | |   [ Ir ao briefing ]     |
|   DEADLINE_PROMISE    "pronto em 24 horas"                 | +--------------------------+
|   A IA não pode prometer. Se o cliente oferece isso,       |
|   digite você mesmo no campo (fica [VEND]).                |
|------------------------------------------------------------|
| Aceitar grava o texto com origem [IA ok], quem aceitou     |
| e quando. Nada entra no site sem clique humano.            |
+------------------------------------------------------------+
```

#### 2.f Celular (< 768 px) e tablet (768 a 1279 px)

```text
+------------------------+ +----------------------------------------------------------------------+
| Studio            [=]  | | < Studio | Dom Corte   (Desf)(Ref)  Salvo v12                        |
|------------------------| | [Estrutura] [Propriedades] [Preview] [Salvar]                        |
| Dom Corte Barbearia    | |----------------------------------------------------------------------|
| Em personalização      | | Gavetas abertas (sobrepõem o preview):                               |
|                        | | +--------------+ +------------------------------+ +----------------+ |
| O editor precisa de    | | | PÁGINAS [x]  | | Desk [Tablet] Cel  - 80% +   | | Hero    [x]    | |
| tela de 768 px ou      | | | > Início     | | .. Hero (selecionado) ...... | | [Conteúdo]     | |
| mais. Aqui você pode:  | | |   Serviços   | | : Barbearia Dom Corte      : | | Estilo SEO     | |
|                        | | | SEÇÕES       | | :..........................: | | Dados          | |
| [ Ver preview ]        | | |   > Hero [*] | | Destaques ...                | | Título         | |
| [ Continuar briefing ] | | |   > Destaq.  | +------------------------------+ | [Barbearia D]  | |
| [ Ver dados do lead ]  | | | BLOCOS       |                                  | (Sugerir IA)   | |
| [ Ver versões ]        | | | [Hero][Txt]  |                                  +----------------+ |
|                        | | +--------------+                                                     |
| Editar: abra no        | | Padrão: só o preview; [Estrutura] abre a                             |
| computador.            | | esquerda, [Propriedades] abre a direita.                             |
| [ Copiar link ]        | +----------------------------------------------------------------------+
+------------------------+
```

#### 2.g Notas por tela

**Briefing (2.c) — as 7 etapas.** Cada etapa cabe em uma tela, salva sozinha ao avançar e pode ser pulada,
exceto Empresa (o nome é obrigatório para marcar o projeto como "pronto").

| Etapa | Campos | Origens aceitas |
|---|---|---|
| 1 Empresa | nome no site*, slogan, história curta, nicho (lista própria), anos de atuação | nome: `CONF`/`VEND`; textos: `VEND`/`IA ok`; nicho: `VEND` |
| 2 Serviços | escopo vendido (vendedor escolhe um serviço do catálogo da agência), serviços do cliente, preço opcional, duração | escopo: `CAT`; serviço/preço/duração: só `VEND` |
| 3 Público | quem atende, bairro/região, diferenciais | `VEND`, `IA ok` (diferenciais) |
| 4 Tom de voz | formal / próximo / descontraído, palavras a evitar, exemplos que o cliente gosta | `VEND` |
| 5 Copy | o que o vendedor quer dizer ("eu dou mais informação de copy"): chamada principal, sobre, chamadas para ação, depoimentos reais | `VEND`, `IA ok`; depoimento: `VEND` + "cliente autorizou" marcado |
| 6 Imagens | logo e fotos enviadas, texto alternativo obrigatório, declaração de direito de uso | `VEND` (upload); nunca foto da Google |
| 7 Contato | WhatsApp, telefone, e-mail, endereço, horários, redes sociais | WhatsApp/telefone: `CANAL` ou `VEND`; endereço: `VEND` (Google só como sugestão) |

**Editor (2.d).** A esquerda e a direita são os "painéis de edição" do pedido do dono; o site fica no meio.
Seleção sincronizada: clicar numa seção no preview seleciona o item na árvore, e o inverso também. A barra
superior concentra salvar, desfazer/refazer, versões, preview em tela cheia, revisão e "Publicar"
(desabilitado, com dica "Publicação fora do escopo desta fase"). No MVP os blocos são os do manifesto do
template (§4.1); a biblioteca livre de blocos entra depois (§5).

**Celular e tablet (2.f).** Abaixo de 768 px o editor não abre: home, seletor, briefing (formulário de uma
coluna), preview e versões funcionam; editar mostra o aviso. Entre 768 e 1279 px o editor abre só com o
preview, e as colunas viram gavetas ("Estrutura" à esquerda, "Propriedades" à direita), uma por vez. A partir de
1280 px ficam as 3 colunas fixas (esquerda 264 px, direita 320 px, centro com no mínimo 640 px), e as laterais
podem ser recolhidas.

---

## 3. Regras de dados (crítico)

### 3.1 Princípio

**O projeto do site só guarda dados próprios.** Todo campo preenchido a partir do lead carrega a origem
(`origin`), e o backend recusa salvar uma origem fora da lista. A lista proposta (`FieldOrigin`) é `CRM`,
`HUMAN_CONFIRMED`, `CHANNEL_CONTACT`, `SELLER_TYPED`, `AI_ACCEPTED` e `TEMPLATE_DEFAULT`. **`GOOGLE_PLACES` não
existe como origem que possa ser gravada.** O escopo vendido (`CAT`) não é campo do site: fica só no briefing,
como referência interna.

### 3.2 Conteúdo da Google: exceção, efêmero e nunca gravado

- **O caso normal é não ter nada da Google.** O TTL padrão é de 24 h (`PLACES_CONTENT_TTL_HOURS`), e a ADR-04
  proíbe reconsulta paga só para exibir dados. Quando a oportunidade chega a `WON`, o conteúdo da Google
  quase sempre já expirou. Briefing e editor são desenhados para funcionar sem ele.
- Quando ainda está no prazo, o conteúdo aparece **só como sugestão de leitura**, com a etiqueta `[G <horas>]`
  e a contagem regressiva. Ele vem de uma rota separada (`lead-context`, §4.2) com `Cache-Control: no-store`.
  O front o mantém só em memória: fora do documento, do autosave, das versões, do histórico de desfazer, do
  `localStorage` e do `sessionStorage`. Quando `expires_at` passa, a sugestão some da tela sem recarregar.
- **Sem botão de copiar.** O vendedor confirma com o cliente e digita (origem `SELLER_TYPED`), ou confirma o
  nome no CRM pelo fluxo de nome a confirmar que já existe (origem `HUMAN_CONFIRMED`). A alternativa com botão
  "confirmar e usar" fica como decisão D4.
- Nota, número de avaliações, fotos e `types` da Google nunca entram no site. O Studio também não mostra
  avaliações da Google.
- **A IA nunca recebe dados da Google.** O contexto enviado ao motor sai só do briefing salvo, que já é próprio.
  Isso evita cópia em `ai_runs`, que está entre os itens "não verificados" do §6.3 da Fase 1.3.
- O backend confere de novo ao salvar: rejeita origem desconhecida (422 `ORIGIN_NOT_ALLOWED`). Ele não detecta
  texto da Google digitado à mão; essa garantia é de processo (revisão) e do desenho sem botão de copiar.

### 3.3 Nome da empresa no site

Ordem proposta: (1) o que o vendedor digitar no projeto (`SELLER_TYPED`); (2) `leads.confirmed_name`
(`HUMAN_CONFIRMED`); (3) vazio, mostrado como "Nome a confirmar", o que bloqueia "pronto para entrega". O
`contact_name` do canal é só sugestão: costuma ser nome de pessoa, e o complemento 2 da ADR-04 o trata como
sugestão. O título da oportunidade não é usado, porque títulos antigos no formato "Site — nome" podem ter
vindo da Google (§6.3 da Fase 1.3).

### 3.4 Correção proposta para o conflito C1

`POST /v1/studio/projects` deixa de ler `companies.display_name`. O comportamento muda, mas o contrato não: o
`company_name` do corpo continua opcional. Como `client_sites.company_name` hoje é `NOT NULL`, a migration
precisa ser *expand*: torná-lo anulável para permitir "Nome a confirmar". Para os nomes já gravados não há
como saber quais vieram da Google, porque a auditoria `studio_project.created` não guarda o nome. A proposta é
listar os projetos criados antes da correção para revisão humana (D3). Nada disso foi implementado.

### 3.5 Templates e imagens

- Só templates próprios ou licenciados com direito de revenda e modificação (ADR-11, proposta), com
  manifesto versionado (§4.1). Framer, Envato e sites de terceiros servem **só como referência visual**:
  nenhum HTML, CSS, imagem ou texto copiado, nada capturado com HTTrack e nenhum "importar site".
- Imagens só por upload humano, com a declaração "imagem do cliente" ou "licenciada" (com nota da licença).
  Sem hotlink e sem buscar imagem na internet. O servidor remove EXIF (inclusive GPS).

### 3.6 Copy, IA e o validador comercial

- **A IA só sugere; o humano aceita.** Nada entra no documento sem clique. Ao aceitar, o campo grava
  `AI_ACCEPTED`, `accepted_by` e `accepted_at`, e a ação vai para a auditoria.
- **A IA nunca escreve preço, prazo, desconto nem gratuidade (falha fechada).** A proposta reaproveita
  `checkCommercialDraft` (`commercial-guardrails.ts:400`) com catálogo **vazio** (`{ services: [] }`) sobre
  cada opção gerada, e só considera `PRICE_NOT_IN_CATALOG`, `DISCOUNT_OR_PROMO` e `DEADLINE_PROMISE`. Com
  catálogo vazio, valor em R$, percentual, desconto e "grátis" viram violação, e prazo vira violação quando há
  contexto de entrega ou preposição ("em 30 minutos", "pronto em 2 dias"). A opção violadora sai da lista e
  aparece resumida com o código (wireframe 2.e).
- **A IA não escreve números.** Pela leitura do código, número sem unidade reconhecida conta como dinheiro, e
  "min" não está na lista de unidades, então "desde 1998", "Rua X, 120" ou "40 min" na copy da IA cairiam em
  `PRICE_NOT_IN_CATALOG` (falso positivo). Regra mais simples: o contexto enviado à IA sai **sem preços,
  durações, telefones, endereços nem anos**, e qualquer número na opção gerada a descarta. Números aparecem no
  site só por campos estruturados digitados por humano (lista de serviços, contato, "desde"). **PENDENTE:**
  validar com teste o comportamento do validador nessas frases; não foi executado.
- **`UNSUPPORTED_SERVICE` é ignorado na copy do site.** Ele confere serviços *da agência* (`SERVICE_CATEGORIES`:
  site, loja virtual, catálogo/cardápio digital, app, tráfego...). Uma copy legítima de restaurante ("veja nosso
  cardápio digital", "peça pelo app") dispararia esse código sem motivo (conflito C2).
- **O catálogo da agência não valida o site do cliente.** Ele entra no briefing só como "escopo vendido":
  o vendedor escolhe o serviço vendido (`[CAT]`: nome e `lead_time_text` como prazo interno). O catálogo não tem
  número de páginas; o limite de páginas vem do manifesto do template. Hoje nada liga a oportunidade a um
  serviço do catálogo (`proposals.items` é Json sem formato definido): **PENDENTE:** pré-preencher a partir da
  proposta quando `items` tiver `service_id`. Preço e promoção **do cliente** só entram digitados por
  humano (`SELLER_TYPED`), em campos estruturados (lista de serviços), e a revisão os lista para conferência.
  Uma "tabela de preços do cliente" por projeto, usada como catálogo do validador, fica para depois (§5).
- Limites conhecidos da IA local (Fase 1.3, §7): 6 a 8 s por chamada com o modelo quente e 24 s com ele frio;
  só um modelo de chat cabe na VRAM, compartilhado com o agente de conversas. Por isso a chamada é
  assíncrona e cancelável, e a indisponibilidade é um estado normal da tela. O AI Engine continua sem acesso
  ao banco: o backend monta o contexto e chama o motor.

### 3.7 Depoimentos e conteúdo de terceiros

Depoimento só com texto real, autor e a marca "cliente autorizou o uso". Nunca avaliação da Google. Blocos
de depoimento vazios aparecem com `[!]` no editor e bloqueiam "pronto" na revisão.

---

## 4. Modelo de dados e contrato PROPOSTOS (não implementar)

### 4.1 Entidades (schema `studio`, Postgres)

| Entidade | Situação | Campos principais (proposta) |
|---|---|---|
| `template_catalog` | existe; estender | `+ niche`, `+ version`, `+ manifest Json` (páginas, seções e blocos permitidos, paleta, fontes), `license` como enum `OWN`/`LICENSED` (resolve C3) |
| `client_sites` | existe; estender | `company_name` anulável (§3.4); `status` com `MOCKUP` se a opção B for aprovada; `+ draft_document Json`, `+ revision int`, `+ briefing_completed_at`, `+ last_edited_at`, `+ last_edited_by`, `+ review_passed_at` |
| `site_briefings` | nova (1:1 com o projeto) | `client_site_id`, `data Json` (por etapa, cada campo `{value, origin, accepted_by?, accepted_at?}`), `completed_steps text[]`, `revision` |
| `site_versions` | nova | `client_site_id`, `number`, `kind` (`AUTOSAVE`/`MANUAL`/`RESTORE`), `label`, `document Json`, `created_by`, `created_at`; único `(client_site_id, number)` |
| `media_assets` | nome já planejado (`rastreabilidade.md:124`) | `client_site_id`, `storage_key`, `mime`, `bytes`, `width`, `height`, `alt`, `rights` (`CLIENT_OWNED`/`LICENSED`), `license_note`, `sha256`, `uploaded_by` |
| `site_exports`, `deployments` | nomes planejados | **fora do escopo** (publicação/exportação) |
| `ai.ai_runs` | existe | `+ kind SITE_COPY` no enum `AiRunKind`; contexto sem dados da Google |

**Páginas e seções ficam dentro do documento JSON, não em tabelas.** Um site tem poucas páginas, e o
documento inteiro é salvo e versionado como uma unidade. Formato:
`{ theme: {palette, fonts}, pages: [{ id, slug, title, seo: {title, description, keyword, og_asset_id},
sections: [{ id, block_type, hidden, props: { <campo>: {value, origin, accepted_by?, accepted_at?} } }] }] }`.
O `block_type` precisa existir no manifesto do template.

### 4.2 Rotas (OpenAPI resumido)

Todas sob `/v1/studio`, com escopo da organização do ator. Criações com `Idempotency-Key`. Concorrência
otimista com `revision`, no mesmo padrão do `PUT /v1/settings/commercial-catalog`.

| Método e rota | Situação | Resumo | Respostas |
|---|---|---|---|
| `GET /templates?niche=` | existe; estender | devolve `niche`, `version`, `manifest`, `license` enum | 200 |
| `GET /projects?status=&opportunity_id=&cursor=` | existe; estender | filtros novos; itens com `briefing_progress`, `last_edited_at` | 200 |
| `POST /projects` | existe; mudar comportamento | não lê mais a Google (§3.4); com a opção B aceita `PROPOSAL`/`NEGOTIATION` → `MOCKUP` | 201, 404, 409 `OPPORTUNITY_NOT_WON`/`PROJECT_ALREADY_EXISTS` |
| `GET /lead-candidates?q=&stage=&has_project=&cursor=` | nova | leads com oportunidade (e os sem oportunidade, marcados), com dados próprios + `origin`. Nome do card: `confirmed_name`; sem ele, `ephemeral_name {value, expires_at}` da Google no prazo, como o CRM já exibe; senão "Empresa sem identificação" | 200 |
| `GET /projects/{id}` | nova | projeto + `draft_document` + `revision` | 200, 404 |
| `PATCH /projects/{id}` | nova | `status` (transições válidas), `company_name`, `template_id` (só antes da primeira edição) | 200, 409 `INVALID_TRANSITION` |
| `GET /opportunities/{opportunityId}/lead-context` | nova (por oportunidade: funciona antes de existir projeto, no seletor e no briefing) | dados próprios do lead com origem + `ephemeral_suggestions[] {field, value, source: GOOGLE_PLACES, expires_at}`; `Cache-Control: no-store`; nada é gravado | 200 |
| `GET/PUT /projects/{id}/briefing` | nova | PUT com `revision` | 200, 409 `REVISION_CONFLICT`, 422 `ORIGIN_NOT_ALLOWED` |
| `PUT /projects/{id}/document` | nova (autosave) | `{revision, document}` → `{revision, saved_at}` | 200, 409 `REVISION_CONFLICT`, 413, 422 `ORIGIN_NOT_ALLOWED`/`BLOCK_NOT_IN_TEMPLATE` |
| `GET /projects/{id}/versions` · `POST /projects/{id}/versions` · `POST /projects/{id}/versions/{n}/restore` | novas | listar; snapshot manual com `label` (Idempotency-Key); restaurar cria versão `RESTORE` | 200/201, 409 |
| `POST /projects/{id}/assets` (multipart) · `DELETE /projects/{id}/assets/{assetId}` · `GET /projects/{id}/assets/{assetId}` | novas | upload com `alt` e `rights`; conteúdo servido pelo backend | 201, 413, 415, 422 |
| `POST /projects/{id}/copy-suggestions` · `GET /projects/{id}/copy-suggestions/{jobId}` | novas | assíncrono (202 + job BullMQ); devolve `options[]` e `removed[] {code, evidence}` | 202, 200, 503 `AI_UNAVAILABLE` |
| AI Engine `POST /v1/site-copy/suggest` | nova (contrato do engine) | recebe só o briefing próprio, tom, campo-alvo e tamanho; devolve opções sem números | 200, 422, 503 |
| exportar / publicar | **não proposto** | fora do escopo; o botão fica desabilitado | — |

Toda mudança acima exige o pacote de contrato (PRD, SDD, `docs/API.md`, `docs/contracts/` e testes), feito
pelo Tech Lead (CLAUDE.md, "Decisões fixas").

### 4.3 Permissões (RBAC, mantendo os padrões do guard)

| Ação | viewer | sales | admin/owner |
|---|---|---|---|
| Ver home, projetos, preview, versões | sim | sim | sim |
| Criar projeto, editar briefing e documento, upload, pedir sugestão da IA, snapshot | não | sim | sim |
| Restaurar versão | não | sim (do projeto que edita) | sim |
| Mudar status para `DELIVERED` ou `CANCELLED` | não | sim (`DELIVERED`) | sim |
| Cadastrar/ativar templates, apagar asset de outro usuário | não | não | sim (`@MinRole('admin')`) |

Quem edita, se qualquer `sales` da organização ou só o responsável pela oportunidade, é a decisão D8. Ações
auditadas (`audit_log`): criar, mudar status, restaurar, aceitar sugestão da IA, enviar e apagar asset.

### 4.4 Autosave e versionamento

- Autosave depois de 10 s sem digitar, ao trocar de página ou de seção e ao sair. Cada gravação incrementa
  `revision`. Em 409 o editor mostra "Outra pessoa salvou a versão N" (2.d.2) com diferença e recarga; não há
  edição simultânea em tempo real.
- Snapshot em `site_versions`: a cada salvamento manual, a cada 10 min de edição contínua e antes de toda
  restauração. Ficam os últimos 50 `AUTOSAVE`; `MANUAL` e `RESTORE` não expiram.
- Desfazer e refazer: no navegador, em memória, até 100 passos; não são persistidos. Se a gravação falhar, o
  rascunho fica em `sessionStorage` (só a aba). O documento não contém dados da Google por construção, então
  esse rascunho também não.

### 4.5 Limites de tamanho

| Item | Limite proposto | Observação |
|---|---|---|
| Documento JSON (`PUT /document`) | 512 kB | hoje vale o padrão de 100 kB do Express; subir o limite só nessa rota |
| Briefing JSON | 64 kB | |
| Imagem | JPEG, PNG ou WebP; até 5 MB; até 6000 px no maior lado | SVG fica fora do MVP (risco de script); o servidor gera WebP e remove EXIF |
| Assets por projeto | até 60 arquivos e 100 MB | |
| Textos | título até 120, parágrafo até 2.000, SEO title 60 e description 155 caracteres | contadores na UI (2.d.1) |
| Armazenamento | volume local do Docker (nada em nuvem) | backup entra no plano de volumes (D5) |

### 4.6 O que é reaproveitado

| Já existe | Uso no Studio novo |
|---|---|
| `client_sites`, `template_catalog`, as 3 rotas `/v1/studio/*` | base do projeto; estendidos, não substituídos |
| Tela SCR-040 (KPIs, biblioteca, painel, lista) | vira a home (2.a) |
| `Idempotency-Key` (`@Idempotent`), `AuditService.record`, cursor `CursorQuery` | criação, upload, snapshot, listas |
| Padrão `revision` do catálogo comercial | concorrência do briefing e do documento |
| `leads.confirmed_name` e o fluxo "nome a confirmar" | origem `HUMAN_CONFIRMED` |
| `conversations.contact_name` e `contact_address_source = CHANNEL` | origem `CHANNEL_CONTACT` |
| `checkCommercialDraft` | filtro das sugestões da IA (§3.6) |
| `ai_runs`, fila BullMQ, cliente do AI Engine | sugestão de copy assíncrona |
| Guard de papéis (`MinRole`) | RBAC (§4.3) |

### 4.7 Status do projeto e transições

"Pronto para entrega" **não é status**: é a revisão sem bloqueios, gravada em `review_passed_at`. Qualquer
edição posterior apaga esse registro.

| De | Para | Gatilho | Quem |
|---|---|---|---|
| (novo) | `DRAFT` | `POST /projects` com oportunidade `WON` | sales |
| (novo) | `MOCKUP` | `POST /projects` com `PROPOSAL`/`NEGOTIATION` (só com a opção B) | sales |
| `MOCKUP` | `DRAFT` | oportunidade vira `WON` (automático, mesmo projeto) | sistema |
| `MOCKUP` | `CANCELLED` | oportunidade vira `LOST` (automático) ou cancelamento manual | sistema / admin |
| `DRAFT` | `IN_PROGRESS` | primeira gravação do documento no editor (automático) | sistema |
| `IN_PROGRESS` | `DELIVERED` | "Marcar como entregue", que exige `review_passed_at` | sales |
| `DELIVERED` | `IN_PROGRESS` | reabrir para ajustes | admin |
| qualquer (exceto `CANCELLED`) | `CANCELLED` | cancelamento manual | admin |

Outras transições → 409 `INVALID_TRANSITION`. Os KPIs do §5.3 derivam deste quadro.

---

## 5. Escopo em fatias, riscos e decisões

### 5.1 Fatias

| Fatia | Conteúdo |
|---|---|
| **MVP do editor** (mínimo útil) | seletor de lead (regra WON atual); manifesto nos 3 templates próprios; briefing de 7 etapas; editor em 3 colunas com páginas e seções **do template** (reordenar, ocultar, editar texto e imagem); painel direito com Conteúdo, Estilo (paleta e par de fontes do template), SEO e Dados do lead; preview desktop/celular; etiquetas de origem; autosave com `revision`; versões manuais e restauração; upload de imagem; revisão (2.d.3); correção do C1 |
| **Depois** | sugestão de copy com IA (2.e), depois de medir a disputa de VRAM com o agente de conversas; opção B (maquete); biblioteca livre de blocos; preview tablet e zoom; diferença visual entre versões; tabela de preços do cliente usada pelo validador; CRUD de templates para admin; mais templates por nicho; editor no tablet (D9) |
| **Fora de escopo** | publicação, domínio, sitemap e indexação; exportação de código (FR-STUDIO-001 / ADR-11); hospedagem; loja virtual; edição colaborativa em tempo real; IA que gera imagem; importar site existente ou de terceiros; fotos ou avaliações da Google |

IDs de requisito sugeridos, a registrar pelo Tech Lead:

- FR-STUDIO-003: seletor e briefing com origem por campo.
- FR-STUDIO-004: editor, autosave e versões.
- FR-STUDIO-005: sugestão de copy com IA local validada.
- FR-STUDIO-006: retenção, ou seja, nenhum conteúdo da Google no projeto.

Telas: SCR-041 a SCR-046 conforme o §1.2.

### 5.2 Riscos

| # | Risco | Mitigação proposta |
|---|---|---|
| R1 | Conteúdo da Google gravado no site (jurídico, §6.3 S2) | origem obrigatória; rota efêmera; sem botão de copiar; IA sem dados da Google; correção do C1 |
| R2 | IA local lenta ou ocupada, disputando a única vaga de VRAM com o agente de conversas | IA fora do MVP; chamada assíncrona e cancelável; estado "indisponível"; o agente de conversas tem prioridade |
| R3 | Editor visual é caro e cresce sem limite | MVP só com blocos do manifesto; sem *drag and drop* livre de layout |
| R4 | Imagens em disco local: backup e espaço | limites do §4.5; volume dedicado; plano de backup (D5) |
| R5 | Duas pessoas editando o mesmo projeto | `revision` + 409 + diferença; sem tempo real |
| R6 | XSS pelo conteúdo do cliente no preview | texto sem HTML livre (rich text com lista fechada de marcas); preview em `iframe` com `sandbox` e CSP; sem SVG |
| R7 | Contrato de template divergente entre front e back (C3) | manifesto e enum de licença no contrato antes do editor |
| R8 | Trabalho perdido em maquetes que não fecham (opção B) | limite de maquetes por vendedor; cancelamento automático quando a oportunidade vira `LOST` |
| R9 | Limite de corpo padrão (100 kB) corta o autosave | limite próprio na rota do documento (§4.5) |

### 5.3 KPIs da home (conflito C4)

Proposta sem mudar o enum, com KPIs **derivados**:

- "Briefings pendentes" = `DRAFT` com briefing incompleto.
- "Estruturas prontas" = `DRAFT` com briefing completo e sem edição no editor.
- "Em personalização" = `IN_PROGRESS`.
- "Entregues" = `DELIVERED`.

O texto "Status: Briefing pendente" do painel passa a seguir a mesma regra.

### 5.4 Decisões que o dono precisa tomar

| # | Decisão | Recomendação |
|---|---|---|
| D1 | Só `WON` cria projeto, ou também maquete em `PROPOSAL`/`NEGOTIATION` (opção B)? | B, depois do MVP, sem exportação e com marca d'água |
| D2 | KPIs derivados (§5.3) ou novos status no enum? | derivados |
| D3 | Nome confirmado por humano a partir da sugestão da Google vira dado próprio? (pendente jurídico, §6.3) E o que fazer com os `company_name` já gravados (C1)? | aguardar o jurídico; até lá, nome só por `VEND`/`CONF` e revisão dos projetos antigos |
| D4 | Sugestão da Google: só leitura (digitar de novo) ou botão "confirmar e usar"? | só leitura |
| D5 | Onde guardar imagens: volume local ou armazenamento compatível com S3 rodando localmente | volume local; nada em nuvem |
| D6 | IA de copy no MVP ou depois? | depois (R2) |
| D7 | O site do cliente pode mostrar preço digitado pelo vendedor? | sim, só em campo estruturado `VEND` e conferido na revisão |
| D8 | Quem edita: qualquer `sales` da organização ou só o responsável pela oportunidade? | qualquer `sales`, com auditoria |
| D9 | Editor no tablet (768 a 1279 px, gavetas) ou só a partir de 1280 px? | gavetas; também cobre zoom de 200% (§6) |
| D10 | Aprovar a ADR-11 (templates próprios/licenciados, manifesto, licença `OWN`/`LICENSED`) | pré-requisito do editor |
| D11 | Onde fica o código que desenha cada bloco: componentes do frontend (preview) reaproveitados na futura exportação, ou um pacote de renderização separado? Isso define o preview e a exportação da ADR-11 | componentes React por bloco no frontend, com o manifesto do template como contrato; a exportação reaproveita esses componentes depois |

---

## 6. Acessibilidade e responsividade do editor

**Teclado e estrutura**

- Regiões com rótulo: barra superior (`header`), "Páginas e seções" (`nav`), "Preview" (`main`) e
  "Propriedades" (`aside`). Links de pular para "Ir ao preview" e "Ir às propriedades". F6 alterna entre as
  regiões.
- **Árvore de seções** com `role="tree"`/`treeitem`, `aria-level`, `aria-expanded`, `aria-selected` e tabindex
  móvel (um só item com `tabindex=0`). Teclas:
  - Setas para cima e para baixo movem o foco.
  - Direita e esquerda expandem e recolhem.
  - Home e End vão ao primeiro e ao último item.
  - Enter seleciona o item, o que também seleciona a seção no preview e abre as propriedades.
  - Alt+seta para cima e Alt+seta para baixo reordenam, com anúncio em `aria-live="polite"` ("Hero movida
    para a posição 2 de 5").
  - Delete oculta a seção, com confirmação e opção de desfazer.

  Todo arrastar e soltar tem alternativa por teclado e por menu ("Mover para cima/baixo").
- Preview em `iframe` com `title` ("Preview do site, página Início"). O foco não fica preso nele. A seleção por
  clique é um atalho de mouse; a árvore é o caminho completo por teclado.
- Atalhos: Ctrl+S salva, Ctrl+Z desfaz, Ctrl+Shift+Z ou Ctrl+Y refaz, "?" abre a lista de atalhos. Nenhum
  atalho de tecla única fora de campo de texto (WCAG 2.1.4).
- Gaveta da IA e gavetas do tablet: `role="dialog"` com `aria-labelledby`. Esc fecha a gaveta e o foco volta
  ao botão que a abriu ("Sugerir com IA").

**Foco, estados e anúncios**

- Foco sempre visível, com contorno de 2 px na cor da marca e contraste de pelo menos 3:1 com o fundo.
- "Salvando..." e "Salvo 14:02 v12" ficam em `role="status"`. Erro de gravação e conflito ficam em
  `role="alert"`. O carregamento usa `aria-busy`.
- Etiquetas de origem e alertas nunca dependem só de cor: o texto da etiqueta (`[CANAL]`, `[!]`) também aparece
  para leitor de tela, como "origem: contato da conversa".

**Contraste e conteúdo do site do cliente**

- A UI do editor segue AA: texto com 4,5:1 e componentes e ícones com 3:1, nos temas claro, escuro e do
  sistema. Vale o seletor de tema que já existe no app.
- O preview mostra o site com a paleta do próprio site, sem herdar o tema do app.
- A aba Estilo mede o contraste da paleta do site e alerta abaixo de AA (2.d.1). A revisão bloqueia "pronto"
  quando falta texto alternativo, quando a página tem mais de um H1 ou nenhum, ou quando o contraste do texto
  está abaixo de AA.

**Responsividade**

| Largura | Comportamento |
|---|---|
| < 768 px | sem editor; home, seletor, briefing (uma coluna), preview, dados do lead e versões |
| 768 a 1279 px | editor só com o preview; esquerda e direita em gavetas, uma por vez (D9) |
| >= 1280 px | 3 colunas (264 / mínimo 640 / 320 px), laterais recolhíveis |
| zoom de 200% em tela de 1280 px | cai no modo de gavetas, sem rolagem horizontal (WCAG 1.4.10) |

- Alvos de toque de pelo menos 24 × 24 px (WCAG 2.5.8), e 44 px nas gavetas do tablet.
- Respeita `prefers-reduced-motion`: sem animação ao trocar de dispositivo no preview nem ao abrir gavetas.


## Decisões do Victor (2026-11-18)

| # | Decisão |
|---|---|
| D1 | **Aprovada a opção B:** quando o lead demonstra interesse, o projeto pode nascer como maquete (`MOCKUP`), antes do `WON`. Momento de implementação a definir. |
| D3 | Nomes já gravados em `client_sites.company_name` (conflito C1): **aguardar o parecer jurídico**. |
| D4 | **Nome pode ser confirmado a partir da sugestão do Google** (botão "confirmar e usar"); depois de confirmado por humano, vira dado próprio. Recomendação anterior ("só leitura") substituída. Observação: a leitura jurídica da retenção (`RELATORIO-FINAL.md` da Fase 1.3, §6.3) continua como pendência registrada. |
| D6 | **IA de copy fora do primeiro lançamento**, mantida no plano para depois. |
| D7 | Site do cliente **só mostra preço digitado por uma pessoa**. |
| D10 | **ADR-11 aprovada** (Aceita para planejamento; ratificação com Jhonata pendente). |

D2, D5, D8, D9 e D11 seguem com a recomendação do documento até decisão contrária.
