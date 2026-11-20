# Runbook — WhatsApp real (Baileys) e campanha diária

> Criado em 2026-11-19 para o primeiro dia de prospecção com o número dedicado de WhatsApp Business.
> **Baileys é um cliente NÃO oficial do WhatsApp.** O número pode ser restrito ou banido pelo WhatsApp; o dono
> assumiu esse risco (decisão de 2026-11-19). Use um número dedicado, nunca o pessoal.

Portas: frontend **3100**, backend **3101**, gateway **3102** (só local, nunca publicada fora de 127.0.0.1).

Conectar o WhatsApp **não envia nada**. Toda mensagem continua passando por opt-out, permissão de contato, estado
da conversa e por uma autorização assinada que o gateway reconfirma no backend no instante do envio.

---

## 1. Escolha um caminho (não misture)

| Caminho | Quando usar | O que roda onde |
| --- | --- | --- |
| **A. Tudo no host** | Desenvolvimento no Windows, mais fácil de ver logs | Postgres/Redis no Docker (`db:up`); backend, worker, gateway, frontend e AI Engine no host |
| **B. Tudo no Docker** | Deixar ligado o dia todo | Tudo em containers, com o override `docker/compose.whatsapp-real.yml` |

No caminho A o gateway escuta em `127.0.0.1:3102` e chama o backend em `http://localhost:3101`. No caminho B ele
escuta só na rede interna do Docker (`http://whatsapp-gateway:3102`). Um backend no host não alcança um gateway em
container e vice-versa.

## 2. Gere os segredos (uma vez)

PowerShell:

```powershell
node -e "for (const n of ['GATEWAY_INTERNAL_TOKEN','GATEWAY_SEND_SIGNING_SECRET','BACKEND_CALLBACK_TOKEN']) console.log(n + '=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('WA_CREDENTIALS_KEY=' + require('crypto').randomBytes(32).toString('base64'))"
```

Git Bash / Linux: `openssl rand -hex 32` (três vezes) e `openssl rand -base64 32` (a chave).

Guarde a `WA_CREDENTIALS_KEY` num gerenciador de senhas: ela cifra a sessão. Perdeu a chave = parear de novo.
Nunca commite o `.env`.

## 3. Descubra o id da sua organização

Com o Postgres de pé (`pnpm run db:up` ou `pnpm run docker:up`):

```powershell
docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml exec postgres psql -U fareja -d fareja -c "select id, name from core.organizations;"
```

## 4. Preencha o `.env` da raiz

```dotenv
# --- backend + worker ---
MESSAGING_PROVIDER=whatsapp_gateway
GATEWAY_URL=http://localhost:3102            # caminho B: o override troca sozinho
GATEWAY_SESSION_ID=principal
GATEWAY_ORGANIZATION_ID=<id da etapa 3>

# --- gateway ---
MESSAGING_MODE=baileys                       # trava 1
WA_REAL_SESSION_ENABLED=true                 # trava 2
WA_ORGANIZATION_ID=<o mesmo id>
WA_SESSION_ID=principal                      # o mesmo de GATEWAY_SESSION_ID
WA_CREDENTIALS_KEY=<base64 da etapa 2>
GATEWAY_INTERNAL_TOKEN=<hex>
GATEWAY_SEND_SIGNING_SECRET=<hex>
BACKEND_CALLBACK_TOKEN=<hex>
BACKEND_INTERNAL_URL=http://localhost:3101
WA_DATA_DIR=backend/gateways/whatsapp/data
```

Os três segredos são os **mesmos** para backend, worker e gateway (é o mesmo `.env`).

## 5. Suba

**Caminho A (host)** — um terminal para cada:

```powershell
pnpm run db:up
pnpm run db:migrate          # aplica 20261119100100_campaigns
pnpm run dev:backend         # 3101
pnpm run dev:worker          # envia a campanha e gera os rascunhos — precisa estar ligado
pnpm run dev:gateway         # 3102, modo real
pnpm run dev:ai              # IA local (Ollama precisa estar aberto)
pnpm run dev                 # 3100
```

**Caminho B (Docker)**:

```powershell
pnpm run db:up
pnpm run db:migrate          # migrations não rodam no "up" (docker/README.md)
pnpm run docker:up:whatsapp-real
pnpm run docker:ps
```

O gateway sobe **sem parear**: fica aguardando (`idle` → a tela mostra "Desconectado"). Se ele se recusar a subir,
o log diz qual variável falta (só o nome, nunca o valor).

## 6. Pareie o número (Configurações → WhatsApp)

1. Entre como **proprietário ou administrador** e abra **Configurações → WhatsApp**.
2. Confira: "Envio real: Habilitado no servidor" e modo **Baileys**.
3. Clique **Conectar com QR Code** e, no celular do número dedicado: WhatsApp Business → **Aparelhos conectados →
   Conectar um aparelho** → aponte para o QR. O QR renova sozinho.
   Ou **Conectar com código**: digite o número em `+55DDDNÚMERO` e, no celular, "Conectar com número de telefone".
4. O status vira **Conectado**. Pronto.

## 7. Antes da primeira campanha

- **Configurações → Perfil**: seu nome (vai assinado nas mensagens: "Olá, sou Victor…").
- **Configurações → Empresa**: nome comercial (entra como "da Sua Empresa").
- **Configurações → Catálogo comercial**: cadastre **"Site"** (e outros serviços que vai oferecer). Sem o
  serviço no catálogo, o validador marca "site" como serviço não autorizado e a aprovação recusa o texto.
- **Agente IA**: o rascunho usa a apresentação e os serviços da versão **ativa**.

## 8. Campanha diária (Campanhas, na barra lateral)

1. **Nova campanha**: nichos (4–5), cidade, status (padrão Novo/Pesquisado/Qualificado), filtro de site
   ("sem site", "só rede social"), score mínimo, 5 por nicho, teto 20/dia, janelas 09:00–12:00 e 14:00–18:00
   (America/Sao_Paulo, metade em cada), intervalo de 3 min. Veja a **prévia da lista** antes de salvar.
2. **Gerar lote do dia**: escolhe os melhores por nicho e o worker escreve um texto diferente para cada empresa pela
   IA local. IA fora → modelo com variáveis, marcado "revisar".
3. **Revise**: edite, descarte ou aprove (um a um ou em lote, só os que você conferiu). Na aprovação você registra a
   base legal (**interesse legítimo B2B**) com a justificativa — fica auditado, por lead.
4. **Agendar**: o worker envia **um por vez**, só dentro das janelas, respeitando teto e intervalo.
5. **Painel do dia**: enviados, agendados, respostas, opt-outs, próxima janela. Respostas chegam em **Conversas**.

**Modo manual** (plano B se o Baileys der problema): na criação escolha "Envio manual". Depois de agendar, cada
item aprovado tem **Copiar texto** / **Abrir no WhatsApp**; mande pelo app e clique **Marcar como enviado**.

### Cuidados do primeiro dia

- **Crie a campanha DEPOIS de conectar o WhatsApp real.** O canal fica fixado na criação: campanha criada no simulado
  não aprova nem envia depois (pausa com "o canal do servidor mudou"); crie outra.
- O teto diário é **por campanha**: duas campanhas ativas no mesmo número somam os tetos. Comece com uma.
- Só entram leads com **celular** brasileiro (+55 DDD 9XXXXXXXX). O gateway não confere se o número tem WhatsApp
  antes de enviar: teste primeiro mandando uma mensagem para um número seu.
- A mensagem é assinada com o **nome do Perfil de quem aprova**; se outra pessoa gerou o lote, edite o texto.
- O worker precisa estar ligado (gera os rascunhos e envia).

### Pausa automática

A campanha pausa sozinha quando, no dia, falhas + bloqueios + opt-outs chegam ao limite (padrão 3) ou quando o
WhatsApp desconecta. Nada falhado é reenviado. Resolva a causa e clique **Retomar** (a contagem recomeça).

## 9. Conferir status

- Tela: Configurações → WhatsApp (atualiza sozinho).
- API: `GET http://localhost:3101/v1/messaging/status` (logado) → `real_sending_enabled: true` e
  `connection: connected`.
- Gateway (caminho A): `curl http://127.0.0.1:3102/health`.

## 10. Desconectar

Configurações → WhatsApp → **Desconectar** (owner/admin). Desvincula o aparelho e apaga a credencial do gateway.
Para voltar ao simulado: `MESSAGING_PROVIDER=simulated`, `MESSAGING_MODE=simulated` e reinicie (caminho B: suba sem
o override, `pnpm run docker:up`).

## 11. Backup da sessão

A sessão fica cifrada com `WA_CREDENTIALS_KEY` (sem a chave o backup não serve).

- Caminho A: copie a pasta `backend/gateways/whatsapp/data` com o gateway parado.
- Caminho B:

```powershell
docker run --rm -v fareja_whatsapp_sessions:/data -v "${PWD}:/backup" alpine tar czf /backup/wa-sessions.tgz -C /data .
```

Nunca coloque o backup no Git. Nunca rode dois gateways com a mesma sessão (o WhatsApp derruba o anterior).

## 12. Se cair

| Sintoma | O que fazer |
| --- | --- |
| "Conectando…" por alguns segundos | Normal: o gateway reconecta sozinho (até 10 tentativas, com espera crescente) |
| "Desconectado" depois de reiniciar | Sem credencial salva (pasta/volume trocado ou chave diferente): pareie de novo |
| "Sessão encerrada" / "Falha de autenticação" | O aparelho foi desvinculado no celular, outra sessão tomou o lugar ou a credencial não abre: pareie de novo |
| Campanha "Pausada: WhatsApp desconectado" | Reconecte em Configurações → WhatsApp e clique **Retomar** na campanha |
| Campanha "Pausada: limite de falhas" | Veja os itens com falha no painel; corrija (opt-outs são respeitados para sempre) e **Retomar** |
| "Gateway indisponível" na tela | Gateway parado ou porta 3102 ocupada; veja o log do gateway |
| Envio "em verificação" | Resultado desconhecido: **não reenvie**; confira no celular e resolva na revisão de envios |
| Número restrito pelo WhatsApp | Pare as campanhas, use o modo manual e reduza o teto diário |

## 13. Verificação feita em 2026-11-19 (sem parear)

Gateway subiu em modo `baileys` com segredos descartáveis, pasta de sessão temporária e Redis de teste: ficou em
`idle` ("no stored credentials; waiting for authorized pairing"), sem abrir conexão com o WhatsApp; o backend
leu `gateway_mode: baileys`, `real_sending_enabled: true`, `connection: disconnected`; um envio sem assinatura
válida foi recusado (401 `AUTH_INVALID_SIGNATURE`); nenhum arquivo de sessão foi criado. O QR (`qr_pending`) só
aparece depois de "Conectar" (abre conexão com o WhatsApp), o que não foi feito.
