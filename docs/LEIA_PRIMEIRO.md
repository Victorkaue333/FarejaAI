# Fareja.AI — Guia do pacote de especificações

**14 documentos atualizados**, mais o inventário de todos os títulos e uma cópia integral de cada documento de origem.

## Critério de preservação

- Preservamos o número, ordem e nível de todos os títulos Markdown, inclusive as seções legadas.
- A pasta `templates_originais/` citada na primeira transposição **não foi entregue** ao repositório. As versões anteriores à Fase 1.1 estão em `docs/archive/pre-fase-1.1/`; os títulos originais estão listados em `INVENTARIO_ESTRUTURAL.md`.
- Adaptamos os **corpos** para o domínio Fareja.AI; isso não significa transposição literal dos 4.704 versos de ADRs nem afirmação de módulos já implementados.
- Títulos sem equivalente passaram a ter observações de transição, evitando transportar regras de viagem, Trust Tiers, SOS e milhas para um CRM.
- Todos os contratos de API, schemas e decisões estão marcados como **propostos** até revisão do código.

## Colocação no repositório

`README.md`, `CLAUDE.md` e `PROJECT_CONTEXT.md` na raiz. Documentos de domínio em `docs/`, SDD em `docs/spec/`. O arquivo `AGENTS.md` fica na raiz, como é convenção para Codex, Claude Code e Cursor.

## Próximo passo obrigatório

Auditoria (Fase 1) e regularização da spec (Fase 1.1, 2026-11-18) concluídas; relatório em `docs/reports/fase-1.1-estrutura.md`. Próximo passo: revisão humana das decisões pendentes listadas em `docs/spec/plano-fundacao.md` e aprovação do SDD antes de implementar.

## Atenção

Esta é a **primeira transposição estruturada**, não uma spec homologada linha a linha. Se desejar preservar também a granularidade de cada tabela e linha do conteúdo antigo, use os originais anexados como matriz de conferência; conteúdos próprios do Glipy Travel não devem ser reproduzidos como fatos do Fareja.AI.
