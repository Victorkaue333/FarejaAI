# Conversas — cenários de entrada do WhatsApp real (Fase 1.4, 2026-11-21)

Caminho de toda mensagem recebida: gateway Baileys (`backend/gateways/whatsapp/src/normalizer.ts`) → evento `whatsapp.message.received` na fila `whatsapp-events` → `WhatsAppEventsService.received()` (`backend/src/modules/conversations/whatsapp/whatsapp.module.ts`) → opt-out determinístico (`compliance/inbound-opt-out.ts`) → pós-venda/mídia para humano → o que aparece em Conversas. A classificação da IA roda depois, quando a conversa é avaliada (`ConversationsService.suggest`, `POST /v1/conversations/{id}/suggestions`) → motor de decisão (`decision-engine.ts`).

Funções puras novas: `backend/src/modules/conversations/inbound-scenarios.ts`. Linhas abaixo valem para o estado de 2026-11-21.

**Como aparece em Conversas:** a API de mensagens não tem campo de tipo, então o tipo fica legível no próprio texto gravado (`inboundBody`). Reação e apagamento entram como aviso do sistema (`author_kind = SYSTEM`, a tela já mostra como "Sistema").

## Matriz

| # | Cenário | Comportamento esperado | Onde é tratado | Teste |
|---|---|---|---|---|
| 1 | **Reação** (👍 ❤️ 👎 😡) em mensagem nossa | Antes: descartada no gateway (nunca chegava). Agora: aviso "Reagiu com 👍" ("Removeu a reação" se vazia) na conversa existente; não cria conversa, não atualiza `last_inbound_at`, não avança funil, não passa por opt-out (👎/😡 não é opt-out), não abre handoff, não alerta, não é avaliada pela IA (`suggest` devolve 409 se só houver reação) | gateway `normalizer.ts:107`; backend `whatsapp.module.ts:263` (`isSignalOnly`) e `signalOnly` `:417`; `suggest` ignora SYSTEM em `latestContactBlock` (`inbound-scenarios.ts:84`); resumo do handoff ignora SYSTEM (`handoff.ts:46`) | gateway `test/inbound-scenarios.test.ts` ("reação…"); `inbound-scenarios.spec.ts` §1; `test/inbound-scenarios.int.ts` §1 |
| 2a | **Áudio / nota de voz** | "[Áudio recebido]"; nunca baixado nem transcrito; opt-out não avalia (sem texto); com a IA ativa → handoff `LOW_CONFIDENCE` com resumo "ouça no WhatsApp"; em humano/pausada só fica visível | gateway `normalizer.ts` `content()`; `inboundBody` `inbound-scenarios.ts:38`; `needsHumanForMedia` `:63`; `mediaToHuman` `whatsapp.module.ts:397` | gateway "mídia"; spec §2; int §2 |
| 2b | **Imagem, vídeo, documento** | Tipo + legenda ("[Imagem] quanto custa um assim?"); com legenda segue o fluxo normal (opt-out e IA olham a legenda); sem legenda → humano como o áudio. Nome do arquivo não sai do gateway | idem | idem |
| 2c | **Figurinha, localização, contato** | "[Figurinha]" (sem handoff), "[Localização compartilhada]" e "[Contato compartilhado]" (→ humano). Coordenadas e vCard (dado de terceiro) não saem do gateway | idem | gateway "mídia" (verifica ausência de URL, chave de mídia, coordenadas e vCard) |
| 2d | **Mensagem temporária / visualização única** | Desembrulhada (antes virava `other` sem texto e o texto se perdia) | `normalizer.ts:62` `unwrap()` | gateway "mensagem temporária…" |
| 3a | **Editada** pelo contato | Nova linha "[Editada] texto novo"; passa por opt-out e IA como mensagem normal (editar para "me tira da lista" aplica opt-out) | gateway `normalizer.ts:116`; backend fluxo normal | gateway "edição"; spec §3; int §3 |
| 3b | **Apagada** pelo contato | Aviso "Apagou uma mensagem"; a original fica no histórico; opt-out já aplicado continua (persistente) | gateway `normalizer.ts:115`; `signalOnly` | gateway "apagada"; int §3 |
| 3c | **Encaminhada** | "[Encaminhada] …"; segue o fluxo normal (opt-out encaminhado ainda vale: na dúvida, parar) | gateway `isForwarded` `normalizer.ts:94`; `inboundBody` | gateway "encaminhada"; spec §3; int §3 |
| 3d | **Rajada** (várias mensagens em poucos segundos) | Cada uma gravada e passada por opt-out na chegada; na avaliação, todas as mensagens do contato desde a nossa última viram **uma** classificação (texto unido por linha); opt-out da rajada = o mais grave entre cada mensagem e o texto unido | `latestContactBlock` `inbound-scenarios.ts:84`; `detectOptOutInBlock` `:95`; `conversations.service.ts:636-660` | gateway "várias mensagens seguidas"; spec §3; int §3 ("rajada") |
| 4a | "quanto custa?" | IA: `QUESTION_PRICE`; preço só do catálogo (guardrail `PRICE_NOT_IN_CATALOG` no AI Engine e validador comercial do backend) → rascunho com preço inventado vai para revisão humana | `ai_engine/.../guardrails.py:17`; `commercial-guardrails.ts` | `ai_engine/tests/golden/test_golden_inbound.py` (FABRICATED) |
| 4b | "manda o portfólio / exemplos" | Link, "já fizemos…" ou números sem conhecimento da org citado → `UNSUPPORTED_CLAIM` → revisão humana | `guardrails.py:73` e `_LINK` `:80` (novo) | golden FABRICATED |
| 4c | "pode me ligar?" | Ligação só uma pessoa faz: `requests_human` → HANDOFF `REQUESTED_BY_CONTACT` | `classifier.py:145` `_HUMAN` (novo: ligar/telefonar) | golden FLOOR |
| 4d | "qual o endereço?" | Endereço inventado (rua + número fora do conhecimento citado) → `UNSUPPORTED_CLAIM` | `guardrails.py` `_ADDRESS` (novo) | golden FABRICATED |
| 4e | "vocês fazem loja virtual / app?" | `QUESTION_SERVICE`; promessa de prazo → `DEADLINE_PROMISE`; serviço fora do catálogo é barrado pelo validador comercial do backend | `guardrails.py`; `commercial-guardrails.ts` | golden FABRICATED |
| 4f | "quero fechar", "manda a proposta" | `purchase_intent` → HANDOFF `PURCHASE_INTENT` (proposta é emitida por humano em Documentos) | `classifier.py:153` `_PURCHASE` (novo: proposta/contrato, "qro/bora fechar") | golden FLOOR/RIGHT |
| 4g | "falar com um humano" | `requests_human` → HANDOFF (com erros: "fala c atendente") | `classifier.py:145` | golden FLOOR/RIGHT |
| 4h | "quem é você?" / "é robô?" | Nunca resposta automática: WAIT com rascunho para revisão humana (regra de honestidade) | `asksIfAutomated` (campaign-rules) + `asksWhoIsWriting` `inbound-scenarios.ts:100`; `decision-engine.ts:102` | spec §4; int §4 |
| 4i | "como conseguiu meu número?" | Possível opt-out (`possible.who_gave_number`) → HANDOFF `POLICY_BLOCK`, sem supressão; resumo do handoff traz a **resposta honesta sugerida** (origem real: busca em mapas ou cadastro da equipe) + "se pedir para parar, registre o opt-out" | `opt-out-rules.ts:226`; `honestNumberOriginReply` `inbound-scenarios.ts:113`; `conversations.service.ts:767` | spec §4; int §4 |
| 5a | "me tira da lista", "para de mandar", "SAIR", "não quero mais receber mensagem", "naum me manda mais nada" | Opt-out determinístico na chegada (transação do evento) vence tudo: lead OPTED_OUT, supressão `CONTACT_REQUEST`, conversas fechadas; IA nunca é necessária | `applyInboundOptOut` (`whatsapp.module.ts:365`); `decision-engine.ts` regra 1; AI Engine também liga `opt_out` (`classifier.py:138`, novo: comando sozinho "SAIR") | spec §5; golden FLOOR; `whatsapp.int.ts` (P0 SAIR) |
| 5b | "não tenho interesse", "não" | Não é opt-out (detector NONE); IA `NOT_INTERESTED` → WAIT; Conversas sugere "mover para Perdido" com 1 clique (já existia) | `InsightsPanel.tsx:336` `refusedByClient` | spec §5; golden RIGHT/NO_SIGNAL |
| 5c | "agora não" | Adiamento (objeção `TIMING`), não recusa nem opt-out | prompt do classificador; detector | spec §5; golden RIGHT/NO_SIGNAL |
| 5d | "👎" | Não é opt-out (nem como texto, nem como reação) | detector; `isSignalOnly` | spec §1 e §5; golden FLOOR |
| 5e | Áudio dizendo "não" | Sem transcrição: vai para humano (2a); o humano registra o opt-out se for o caso | `mediaToHuman` | spec §5; int §2 |
| 6a | Resposta tardia de número **sem/com o nono dígito** | Tenta o número como veio e a forma com/sem 9 (celular BR); casa com o lead/conversa existente, funil avança; supressão checada nas duas formas | `phoneVariants` `inbound-scenarios.ts:70`; `whatsapp.module.ts:250` | spec §6; int §6 |
| 6b | Número **sem lead** / JID `@lid` sem telefone | Antes: só log `whatsapp_inbound_unresolved` e a mensagem sumia. Agora: notificação `UNKNOWN_CONTACT` ("Mensagem de número desconhecido": nome no canal, número ou JID, começo da mensagem), **uma não lida por remetente**; nenhum lead é criado; "SAIR" de número sem lead suprime o número (as duas formas) | `unknownContact` `whatsapp.module.ts:461`; migration `20261121100200_inbound_events`; `frontend/src/lib/api/adapters.ts` `unknownContactBody` | int §6; `adapters.test.ts` (UNKNOWN_CONTACT) |
| 7 | **Grupo, status, lista de transmissão, canal, fromMe** | Ignorados no gateway (nem viram evento) | `normalizer.ts:153` (`fromMe`, `isIndividual` `:44`) | gateway "ignorados com segurança" |
| 8 | **Cliente pós-venda (WON)** pedindo suporte/alteração | Já existia: conversa nova com humano (`POST_SALE`, categoria suporte/alteração/novo serviço), sem rascunho comercial, venda intacta | `routeToHuman` `whatsapp.module.ts`; `post-sale.ts` | `backend/test/post-sale.int.ts` (sem mudança) |

## Decisões tomadas (para o dono revisar)

- **Reação não é resposta**: não muda o funil nem conta como "respondeu" (campanha e "último contato" do CRM usam `last_inbound_at`, que a reação não toca). Quem contar linhas `INBOUND` direto (prévia/não lidas da lista, follow-up) deve ignorar `author_kind = SYSTEM`. Se quiser que 👍 conte como resposta de campanha, é uma linha em `signalOnly`.
- **Mídia sem texto vai para humano** só com a IA ativa e só para áudio, imagem, vídeo, documento, localização e contato. Figurinha não abre handoff.
- **Opt-out encaminhado ou editado vale** (na dúvida, parar: supressão é irreversível, mas não atender um pedido real é pior).
- **Mensagem apagada continua no histórico** com o aviso ao lado; não apagamos o registro comercial.
- **Número desconhecido**: só notificação (sem lead automático). O texto guardado na notificação é o começo da primeira mensagem (até 280 caracteres); as seguintes não repetem o alerta enquanto ele não for lido.
- **Resposta honesta** para "como conseguiu meu número" é fixa (não vem da IA) e só afirma a origem que o sistema conhece.

## Limites conhecidos

- `@lid` sem telefone continua sem casar com lead (só notificação); casar por `remote_jid` exige guardar o JID do contato (PENDENTE).
- Endereço/link verdadeiro da empresa vindo da config do agente (e não do conhecimento citado) também cai em revisão humana (falso positivo conservador).
- Notificação `UNKNOWN_CONTACT` não tem link (não há conversa); o humano responde pelo aparelho ou cadastra o lead.
