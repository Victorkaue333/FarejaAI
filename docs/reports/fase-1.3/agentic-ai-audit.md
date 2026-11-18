# Auditoria de Agentic AI — System Prompt Universal e Defesa contra Prompt Injection

> Fase 1.3, 2026-11-18. **Somente auditoria e plano**: nenhum prompt, contrato ou fluxo foi substituído. Detalhes com evidência arquivo:linha nos dois relatórios:
>
> - [agentic-ai-arquitetura.md](agentic-ai-arquitetura.md) — itens 1–7 (prompt atual, hierarquia, Markdown, template universal, montagem, configuração por organização, onboarding, ferramentas).
> - [agentic-ai-seguranca.md](agentic-ai-seguranca.md) — itens 8–12 (ameaças, controles, 43 casos adversariais, observabilidade, lacunas e plano).

## Mapa dos 12 entregáveis

| # | Entregável | Onde |
|---|---|---|
| 1 | System Prompt atual no código | arquitetura §1 |
| 2 | Hierarquia de confiança existente × L1–L5 | arquitetura §2 |
| 3 | Estrutura Markdown recomendada | arquitetura §3 |
| 4 | Template universal (identidade · contexto · comportamento · regras) | arquitetura §4 |
| 5 | Fluxo de montagem do prompt | arquitetura §5 |
| 6 | Configuração por organização | arquitetura §6 |
| 7 | Integração com onboarding ("Seu agente comercial" dentro de Agente IA) | arquitetura §7 |
| 8 | Matriz de ameaças | segurança §8 |
| 9 | Controles preventivos e detectivos | segurança §9 |
| 10 | Testes adversariais (43 casos, ≥5 por categoria) e por segmento | segurança §10 |
| 11 | Observabilidade e versionamento | segurança §11 |
| 12 | Lacunas, riscos e plano incremental | segurança §12 e arquitetura (plano) |

## O que já protege hoje (determinístico)

- O AI Engine **não tem ferramentas de ação**: sem banco, sem URL arbitrária, sem envio; Ollama só local.
- O backend recalcula a decisão (regras 1–7) e **nunca promove** a recomendação da IA; `suggestions` nunca envia.
- Opt-out vira supressão imutável no banco (triggers); handoff atômico bloqueia respostas automáticas; o gateway WhatsApp exige autorização assinada e reverificação.
- STOP e HANDOFF usam texto fixo, sem LLM.

## Lacunas prioritárias

1. **Prompt não universal:** classificador e respondedor estão fixos no código e citam "sites e catálogos digitais"; não existe configuração por organização (o campo `commercial_identity` existe no banco e não é usado).
2. **Política global (L1) dependente do RAG:** entra como trecho recuperado, tratado como dado não confiável, e some se o índice falhar.
3. **Guardrails de negócio incompletos:** desconto sem número ("desconto especial", "de graça") e serviço fora do catálogo não são marcados; documento da organização pode "liberar" números via `business_knowledge`.
4. **Opt-out depende do classificador:** com o AI Engine fora, "pare de me mandar" vira HANDOFF (seguro para envio, mas não registra supressão); falta detector determinístico no backend e termos como SAIR/STOP/chega.
5. **Injeção de papel no histórico:** o histórico é montado como `papel: texto`; uma quebra de linha permite forjar uma linha `agent:`.
6. **Observabilidade:** `ai_runs` guarda texto bruto, sem hash/versão de prompt e configuração, sem rastro dos trechos recuperados nem retenção; `playbook_version` é constante.
7. **Seguros por omissão, sem teste que trave:** resumo de conversa e campos da Places ainda não entram no prompt.

Correções pequenas já repassadas ao agente do AI Engine nesta fase (sem reestruturar o prompt): declarar `niche` no contexto, aceitar `catalog`/`playbook_version` na simulação e delimitar `known_objections` e catálogo como dados.

## Plano incremental recomendado (resumo)

| Passo | Entrega | Camada | Aprovação |
|---|---|---|---|
| 1 | Detector determinístico de opt-out no backend (independente da IA) + termos SAIR/STOP/chega | backend | segurança |
| 2 | Escapar quebras de linha/papéis no histórico; testes que travam "resumo e Places fora do prompt" | engine | segurança |
| 3 | Guardrails: desconto sem número, serviço fora do catálogo; números só do catálogo (não do RAG) | engine + backend | segurança |
| 4 | L1 como arquivo de política global versionado carregado sempre (fora do índice vetorial) | engine | arquitetura |
| 5 | Builder central de prompt com template de 4 seções e hash/versão por inferência em `ai_runs` | engine + banco | arquitetura |
| 6 | `ai.agent_configs` versionado (imutável, ponteiro ativo) + contrato aditivo | banco + backend | produto |
| 7 | Aba "Seu agente comercial" em Agente IA (owner/admin), modelos por segmento | frontend | produto |
| 8 | Suíte adversarial (43 casos) e por segmento, com comparação antes/depois | testes | — |
| 9 | Métricas de tentativas bloqueadas, retenção e redação de `ai_runs` | observabilidade | LGPD |

Nenhuma proteção contra prompt injection é absoluta: as operações críticas (envio, preço, desconto, opt-out, CRM) devem continuar bloqueadas **deterministicamente** no backend, mesmo quando o modelo errar.
