-- FR-PROS-008: fonte maps_scraper (coleta no Google Maps, não oficial). Aditiva: só colunas anuláveis.
ALTER TABLE "prospecting"."search_runs" ADD COLUMN "options" JSONB;
ALTER TABLE "prospecting"."search_runs" ADD COLUMN "progress" JSONB;
-- Conteúdo do Google Maps (mesma retenção de details_expires_at; apagado pelo job de retenção).
ALTER TABLE "prospecting"."companies" ADD COLUMN "scraped_extras" JSONB;
