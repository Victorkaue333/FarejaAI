# maps-scraper (Fareja.AI)

Serviço local que coleta empresas no **Google Maps** com um Chrome sem janela. É a fonte
`PLACES_PROVIDER=maps_scraper` da Prospecção (FR-PROS-008). O motor é o do
[google-maps-scraper-kit](https://github.com/Mahanaicoach/google-maps-scraper-kit) (MIT, de Mahan), copiado no
commit `15dd80b` e com pequenas alterações do Fareja. A origem e as alterações estão em [NOTICE](NOTICE), a
licença em [LICENSE](LICENSE) e os créditos do autor em [CREDITS.md](CREDITS.md).

> **⚠️ Coleta automatizada, não oficial.** O Google não oferece nem autoriza esta coleta, que **pode violar os
> termos de serviço do Google**. O dono do projeto (Victor) assumiu esse risco em 2026-11-19 (ADR em
> `docs/DECISIONS.md`; a ratificação com o Jhonata está pendente). A Places API oficial continua sendo o alvo
> do produto. Use com moderação: os limites de volume do backend existem para isso. Não os aumente sem
> decisão explícita.

## O que o serviço faz e o que não faz

- Expõe só a **API de jobs** do motor: `POST/GET/DELETE /api/v1/jobs` e `GET /api/v1/jobs/{id}/download?format=json`.
  A interface web do kit fica desligada e responde 404.
- **Token interno obrigatório.** Toda rota exige o cabeçalho `X-API-Key: $SCRAPER_API_KEY`, com pelo menos 32
  caracteres. Sem ele, o serviço não sobe. No backend, o mesmo valor vai em `MAPS_SCRAPER_TOKEN`.
- **Escuta só em localhost.** No host, escuta em `127.0.0.1` (e `::1`). No Docker, escuta em `0.0.0.0` dentro
  do container, na rede `internal`, e o compose publica a porta só em `127.0.0.1:8791`.
  - O cabeçalho Host precisa ser localhost ou um nome listado em `SCRAPER_ALLOWED_HOSTS`. O compose lista
    `maps-scraper`.
- **Para no primeiro bloqueio do Google**, sem retentativa e sem proxies. Quando o Google mostra captcha ou
  "tráfego incomum", o backend marca a busca como bloqueada e pausa novas buscas por
  `MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS`.
- **Sem dados no disco além da busca.** O backend apaga o job no serviço logo depois de ingerir as linhas.
  - O conteúdo segue a mesma retenção do conteúdo Google (`PLACES_CONTENT_TTL_HOURS`). O `place_id` fica.
- Não envia mensagens, não usa IA e não se atualiza sozinho.
  - O sonar, o disparo, o WhatsApp e o diag_ai do Garimpo, o `update.sh` e o rsync do kit ficaram de fora.

## Limites (no backend, `.env` da raiz)

| Variável | Padrão | O que limita |
| --- | --- | --- |
| `MAPS_SCRAPER_DAILY_SEARCHES` | 6 | buscas por dia por organização (fuso de São Paulo) |
| `MAPS_SCRAPER_MAX_RESULTS` | 40 | empresas por busca |
| `MAPS_SCRAPER_MIN_INTERVAL_MINUTES` | 5 | intervalo mínimo entre buscas (servidor inteiro) |
| — | 1 | buscas ao mesmo tempo (servidor inteiro) |
| `MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS` | 6 | pausa depois de captcha ou bloqueio do Google |
| `MAPS_SCRAPER_NEIGHBORHOOD_MODE` | false | modo "bairro a bairro" (`true` liga) |
| `MAPS_SCRAPER_MAX_NEIGHBORHOODS` | 8 | bairros por busca no modo bairro a bairro |
| `MAPS_SCRAPER_JOB_TIMEOUT_S` | 600 | tempo máximo de um job no motor |

## Como ligar

1. Gere o token com `openssl rand -hex 32` e coloque o mesmo valor em `MAPS_SCRAPER_TOKEN` no `.env` da raiz.
2. No `.env` da raiz, defina `PLACES_PROVIDER=maps_scraper` e `MAPS_SCRAPER_URL=http://127.0.0.1:8791` (no host).
   No Docker, o compose já aponta para `http://maps-scraper:8791`.
3. Suba o serviço de um destes jeitos:

**Docker** (a imagem traz o Chromium do Debian e todas as bibliotecas dele, então resolve o erro
`libnspr4.so` do WSL):

```sh
docker compose --env-file .env -f docker/compose.yml --profile core --profile scraper up -d --build
```

**Host** (precisa de [uv](https://docs.astral.sh/uv/) e de um Chrome, Chromium, Edge ou Brave instalado; para
outro binário, use `CHROME=/caminho`). O motor só usa a biblioteca padrão do Python.

```sh
# Linux/macOS/WSL
SCRAPER_API_KEY=<o mesmo token> backend/gateways/maps-scraper/scripts/run-host.sh
```

```powershell
# Windows
$env:SCRAPER_API_KEY = '<o mesmo token>'; backend/gateways/maps-scraper/scripts/run-host.ps1
```

O token também pode ficar em `backend/gateways/maps-scraper/.env` (`SCRAPER_API_KEY=...`), que o Git ignora.
Os dados do motor ficam em `backend/gateways/maps-scraper/.engine/`, também ignorado pelo Git.

## Testes

Os testes não usam rede, Chrome nem Docker. Os fakes vêm do próprio kit.

```sh
cd backend/gateways/maps-scraper && uv run --group dev pytest -q
```

- `engine/test_fareja.py` cobre as alterações do Fareja.
- Os testes do kit que dependem de arquivos não trazidos ou do comportamento alterado ficam desmarcados em
  `pyproject.toml`, com o motivo.
- O cliente do backend tem testes próprios com fetch mockado (`backend/src/infra/maps-scraper/`) e um teste de
  integração com um serviço falso (`backend/test/prospecting-maps-scraper.int.ts`).
