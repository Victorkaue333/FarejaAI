# Relatório da Fase 1.2 — Fundação executável e MVP navegável

> 2026-11-18. Tudo rodou **localmente**, com dados fictícios. Nada foi commitado, publicado ou enviado. Busca real na Google, WhatsApp real e LLM em nuvem não foram usados.

## 1. Estrutura criada

| Pasta | Pacote | Conteúdo |
|---|---|---|
| `frontend/` | `@fareja/frontend` | Next.js 16 (App Router), 6 telas em `src/ui/pages/<Tela>/`, rotas finas em `src/app`, features em `src/features`, Design System em `src/styles/tokens.css` |
| `backend/` | `@fareja/backend` | NestJS 12 modular: health, auth, organizations, audit, leads, compliance, crm, conversations (+ canal simulado e WhatsApp), ai-gateway, knowledge, notifications, analytics, studio, **prospecting**; worker BullMQ |
| `backend/gateways/whatsapp/` | `@fareja/whatsapp-gateway` | Gateway Baileys independente, **somente modo simulado** |
| `database/` | `@fareja/database` | Prisma 7.10.1, 35 tabelas em 6 schemas, migration `20261118045338_init`, seeds fictícios |
| `ai_engine/` | projeto uv | FastAPI + Ollama local (httpx) + txtai 9.14.0, 10 playbooks pt-BR |
| `docker/` | — | `compose.yml` (perfis `core`, `ai`, `whatsapp`, `ollama`), `compose.dev.yml`, 4 Dockerfiles |
| `.github/workflows/ci.yml` | — | CI por caminho (não executado ainda) |
| `graphify-out/` | — | Grafo do código e docs (consultar primeiro, regra do CLAUDE.md) |

Workspace pnpm na raiz **não** foi unificado: cada pacote tem lockfile próprio (motivo em `docs/spec/plano-fundacao.md` §7).

## 2. Versões instaladas (principais)

Node 26.13 · pnpm 11.3 · TypeScript 6.0.3 · Next 16.4.6 · React 19.3.1 · Tailwind 4.3.5 · TanStack Query 5.107.1 / Table 9.3.1 · NestJS 12.5.1 · BullMQ 6.7.7 · Prisma 7.10.1 · Vitest 5.1.0 · Python 3.13.17 · FastAPI 0.163.2 · txtai 9.14.0 · torch 2.15.0 (CPU) · Baileys 6.7.24 · Postgres 17.12 · Redis 8.8. Listas completas nos READMEs de cada pacote.

## 3. Serviços, Docker e healthchecks

Validado com `docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml --profile core --profile ai up -d --wait`: postgres, redis, backend, worker, ai-engine e frontend **healthy**. Só frontend (3000) e backend (3001) publicam porta, em `127.0.0.1`; Postgres/Redis só no override de dev, também em `127.0.0.1`. AI Engine alcança o Ollama do host pela rede `ai_egress`. Imagens: frontend 311 MB, backend, ai-engine 1,86 GB, whatsapp-gateway 346 MB (perfil `whatsapp` construído, não iniciado).

## 4. Rotas e telas

Telas: `/dashboard`, `/prospeccao`, `/conversas`, `/crm`, `/agente`, `/studio` (+ `/login`). Backend implementa todas as rotas do contrato **exceto campanhas** (fora desta fase). Verificação em navegador real (modo API, login real): as 6 telas carregam sem erro de página e com dados reais.

## 5. Integrações reais × simuladas

| Integração | Situação |
|---|---|
| Banco, filas, sessão, RBAC, FSMs, deduplicação, CRM, Studio (associação) | **Real** |
| IA (classificação, sugestão, RAG) | **Real**, Ollama local `qwen3:8b` + `bge-m3` |
| Google Places | **Simulada** (`FakePlacesClient`, empresas "(fictícia)"); cliente real implementado, testado só com mock |
| Google Maps no frontend | Sem chave → aviso "Mapa indisponível" |
| WhatsApp | **Simulado** (canal SIMULATED no backend; gateway em modo simulado) |
| Campanhas | Não implementadas |
| Editor de sites do Studio | Pós-MVP |

## 6. Testes executados

| Pacote | Resultado |
|---|---|
| database | 36 testes de integração (banco descartável) |
| backend | 309 unitários · 62 de integração (inclui 18 de prospecção) |
| gateway WhatsApp | 64 unitários (+1 pulado no Windows) · 2 de integração (Redis) |
| ai_engine | 113 sem Ollama · 3 ao vivo com Ollama |
| frontend | 149 (inclui fixtures capturadas da API real e contraste AA de 38 pares por tema) |
| Jornada ponta a ponta (API real + IA real) | **34/34 passos** após correção dos detalhes simulados |
| Navegador (6 telas, modo API) | 0 erros de página |

## 7. Deduplicação global (FR-LEAD-005)

Os 9 cenários obrigatórios passaram nos testes de integração: busca repetida na mesma cidade, outro nicho, outra cidade, perdido, cliente, opt-out, duas buscas simultâneas, identidade incerta e organizações separadas. Na jornada real, a segunda busca filtrou os 3 leads importados (`ALREADY_LEAD`). Níveis: `place_id` e CNPJ (alta), domínio+telefone (média, herda exclusão e cria revisão), nome+endereço (baixa, nunca unifica). Locks `pg_advisory_xact_lock` + `ON CONFLICT`.

## 8. Erros encontrados e corrigidos na integração

- Detalhes sob demanda davam 404 no modo simulado (empresas geradas na memória do worker) → a API reidrata pela consulta da execução de origem.
- CRM, Conversas e Studio quebravam em modo API (formatos de resposta divergentes) → adaptadores com validação zod e fixtures reais.
- Frontend em container não recebia `NEXT_PUBLIC_DATA_SOURCE`; login inexistente em produção → override de dev com dono fictício.

## 9. Pendências técnicas

- Respostas da maioria das rotas não têm schema no OpenAPI (a fonte hoje são as fixtures em `frontend/src/lib/api/__fixtures__/live/`).
- Campanhas; rota de decisão de revisão de duplicata; cadastro/aceite de convite; edição de `app_settings` (resposta automática, limiar, catálogo).
- Pedidos de schema: `messaging.send_authorizations` (hoje Redis), inbox de eventos do gateway, `niche` em templates, índice único de conversa aberta.
- Workspace pnpm unificado; CI nunca executada; `graphify` com reextração semântica dos documentos pendente (código já atualizado).
- Termos da Places (retenção), base legal LGPD e aprovação de sessão WhatsApp real.
- Qualidade da IA: "só uso Instagram + quanto custa" foi classificada como pergunta de preço, sem detectar a objeção de Instagram (decisão segura: WAIT).
- Memória: com `qwen3:8b` carregado a RAM livre cai para ~0,5–1 GB.

## 10. Próximo incremento recomendado

1. Documentar no OpenAPI as respostas reais (a partir das fixtures) e fechar as rotas pendentes.
2. Unificar o workspace e rodar a CI.
3. Avaliação do agente de IA em mais cenários pt-BR e escolha final do modelo.
4. Habilitar a Places real com chave restrita e orçamento, após confirmar os termos.
