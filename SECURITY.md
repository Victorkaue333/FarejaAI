# Política de segurança — Fareja.AI

## Versões com suporte

O Fareja.AI está em desenvolvimento (pré-lançamento) e ainda não tem versões publicadas. Só a branch `main` recebe correções de segurança.

| Versão | Suporte |
|---|---|
| `main` | ✅ |
| qualquer outra branch ou cópia antiga | ❌ |

## Como relatar uma vulnerabilidade

**Não abra issue pública** para falhas de segurança.

Use o relato privado do GitHub: aba **Security** do repositório → **Report a vulnerability**. O relato fica visível só para os mantenedores.

Inclua, se possível:

- o componente afetado (`frontend/`, `backend/`, `backend/gateways/whatsapp/`, `ai_engine/`, `database/`, `docker/`);
- passos para reproduzir, versão/commit e ambiente;
- impacto esperado (vazamento de dado, envio indevido de mensagem, acesso entre organizações etc.);
- prova de conceito mínima, **sem** dados reais de terceiros.

Não há prazo garantido de resposta: o projeto é mantido por uma equipe pequena. Relatos são confirmados e tratados por ordem de gravidade.

## O que está no escopo

- Acesso a dados de outra organização (isolamento multi-tenant).
- Contorno de opt-out, supressão de contato, permissão de contato ou aprovação humana — qualquer caminho que leve a **envio de mensagem não autorizado**.
- Prompt injection que altere políticas do agente, preços, prazos ou permissões.
- Falhas de autenticação, sessão, CSRF, RBAC ou idempotência.
- Exposição de segredos (chaves da Google, tokens internos, segredo de assinatura do gateway, credenciais do WhatsApp) em resposta, log ou imagem Docker.
- Retenção de conteúdo do Google Places além do prazo configurado.

## Fora do escopo

- Ataques que exigem acesso físico à máquina ou ao servidor.
- Negação de serviço por volume.
- Engenharia social contra a equipe.
- Vulnerabilidades em dependências sem caminho de exploração no Fareja.AI (relate ao projeto de origem).

## Regras para quem testa

- Teste só em ambiente próprio (local/Docker). Nunca contra instâncias de terceiros.
- Não envie mensagens reais de WhatsApp, não faça chamadas pagas à Google e não use dados pessoais reais.
- Não acesse, altere ou apague dados que não sejam seus.

## Práticas do projeto

- Segredos só no servidor e só em `.env` (fora do Git); o repositório versiona apenas `.env.example`.
- A CI roda varredura de segredos.
- A IA é local (Ollama + txtai); nenhum dado de conversa vai para LLM em nuvem.
- Envio de WhatsApp exige autorização assinada de uso único, revalidada no backend (opt-out, permissão e estado da conversa).
- Baileys é experimental e não oficial; o modo real fica desligado por padrão.
