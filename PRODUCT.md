# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Dois públicos com o mesmo peso (decisão do Victor, 2026-11-24):

- **Equipe da Nascora Technology**, que usa o Fareja.AI no dia a dia para vender criação de sites e sistemas a empresas locais. Prospecta e qualifica no desktop; responde handoffs pelo celular.
- **Clientes externos da futura oferta SaaS**: desenvolvedor independente, agência digital pequena, vendedor que recebe leads aquecidos e sócio/gestor que só acompanha números. Cada tela já precisa fazer sentido para quem não conhece a Nascora nem o código.

Papéis: `owner`, `admin`, `sales`, `viewer` (RBAC aplicado no backend; a interface esconde ou explica o que o papel não pode fazer).

## Product Purpose

Encontrar empresas locais com potencial para serviços digitais, qualificá-las com score explicável, conduzir a conversa comercial com apoio de IA local e entregar a oportunidade ao vendedor humano na hora certa. Fluxo que o MVP precisa provar: **busca → lead qualificado → contato permitido → conversa → handoff humano → proposta**. Sucesso é medido por eventos reais do sistema (leads qualificados por busca, custo por lead, tempo até handoff, conversão), nunca por número inventado.

## Positioning

Prospecção com custo previsível e origem rastreável, e IA que roda na máquina da equipe (Ollama + txtai) e só sugere: o backend decide e envia, e uma pessoa aprova. Ausência de site é indício de oportunidade, nunca prova de necessidade nem autorização de contato. Não é ferramenta de disparo em massa nem robô que fecha venda sozinho.

## Operating Context

- Telas: Dashboard, Prospecção (busca + mapa + lista), CRM (tabela, kanban, gaveta do lead), Campanhas (rascunhos e follow-up com aprovação), Conversas (inbox estilo mensageiro, handoff), Agente de IA (playbook, base de conhecimento, simulador, modelos), Documentos (propostas e contratos em PDF), Configurações (perfil, empresa, marca, catálogo, WhatsApp, alertas, ativação do agente), Website Studio (Pós-MVP) e Login.
- Canal real: WhatsApp via gateway Baileys (experimental, não oficial). Fonte de prospecção: motor local de busca no Google Maps e OpenStreetMap; Places API (New) só quando houver faturamento.

## Capabilities and Constraints

- Interface em português do Brasil; datas, números e reais por `Intl` pt-BR; enums dos contratos nunca aparecem crus.
- Contato comercial só com base legal e permissão registrada; opt-out é permanente; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; nada é enviado sem a política de aprovação.
- Nunca inventar preço, portfólio ou prazo; propostas têm valor informado por humano.
- IA do produto é só local (Ollama + txtai). Nenhum LLM em nuvem.
- Segredos só no servidor; chaves e endereços de integração vêm de variável de ambiente, a interface só mostra estado e teste de conexão.
- Website Studio e Projetos são Pós-MVP.

## Brand Commitments

- Nome: **Fareja.AI**. Paleta aprovada (ADR-10): azul-carbono `#1A1F2B`, petróleo `#264653`, turquesa `#2A9D8F`, dourado `#E9C46A`, laranja `#F4A261`, creme `#FAF3E0`. Fontes Sora (títulos) e Inter (interface).
- Logotipos aprovados em `frontend/public/`; não recriar, distorcer nem recolorir.
- Sem emoji na interface do produto.
- Exceção da tela Conversas (Victor, 2026-11-20): visual de mensageiro inspirado no WhatsApp Web, sem logotipo, nome ou ícone dessa marca.
- Voz das mensagens comerciais: primeira pessoa, como representante ("Oi, tudo bem? Prazer, meu nome é <nome>, representante da Nascora Technology…"), nunca "assistente".

## Evidence on Hand

- Dados reais da organização "Nascora Technology" no ambiente local (buscas reais, catálogo comercial do `seed:comercial`). Não há depoimentos, clientes externos, benchmarks nem metas numéricas; nada disso pode ser inventado em tela.
- Logotipos e ícones em `frontend/public/`.

## Product Principles

1. **Dados primeiro, marca como acento.** Tabela, mapa e conversa ocupam o espaço; a cor marca ação, foco e estado.
2. **A IA sugere, a pessoa decide.** Toda saída da IA é visualmente distinta de mensagem enviada e exige ação humana explícita.
3. **Custo e origem à vista.** Toda busca mostra estimativa antes de rodar e toda empresa mostra de onde veio.
4. **Estado sempre explicado.** Status de lead e de conversa têm rótulo e ícone, nunca só cor; bloqueio diz o motivo.
5. **Sem número fictício.** Painel vazio é melhor que painel inventado.

## Accessibility & Inclusion

WCAG 2.2 AA (NFR-001), verificado em 320, 768 e 1280 px e nos temas claro e escuro. Foco sempre visível, kanban operável por teclado e menu, mapa com equivalente em lista, mudanças relevantes anunciadas por `aria-live`, `prefers-reduced-motion` respeitado.
