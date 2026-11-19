-- Configurações (FR-ADMIN-003): site da empresa na organização. Aditivo: coluna nula, sem default, sem backfill.
ALTER TABLE "core"."organizations" ADD COLUMN "website" TEXT;
ALTER TABLE "core"."organizations"
  ADD CONSTRAINT "organizations_website_check"
  CHECK ("website" IS NULL OR ("website" ~ '^https?://' AND char_length("website") <= 2048));
