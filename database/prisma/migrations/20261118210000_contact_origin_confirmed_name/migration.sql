-- ADR-04 (complemento 2, 2026-11-18): origem do número da conversa e nome do lead confirmado por humano.
-- Aditiva: tipo novo, colunas nulas ou com default constante (sem reescrita de tabela). O backfill só
-- marca a origem dos endereços existentes; nenhum valor é apagado aqui (a retenção faz isso depois).

CREATE TYPE "messaging"."contact_address_source" AS ENUM ('GOOGLE_PLACES', 'CHANNEL');

ALTER TABLE "messaging"."conversations" ADD COLUMN "contact_address_source" "messaging"."contact_address_source";

-- Endereço de conversa com resposta do cliente já é dado próprio; sem resposta, veio da empresa (Google).
UPDATE "messaging"."conversations" c
SET "contact_address_source" = CASE
    WHEN EXISTS (SELECT 1 FROM "messaging"."messages" m WHERE m.conversation_id = c.id AND m.direction = 'INBOUND')
      THEN 'CHANNEL'::"messaging"."contact_address_source"
    ELSE 'GOOGLE_PLACES'::"messaging"."contact_address_source"
  END
WHERE c.contact_address IS NOT NULL;

ALTER TABLE "prospecting"."leads"
  ADD COLUMN "confirmed_name" TEXT,
  ADD COLUMN "confirmed_name_by_user_id" UUID,
  ADD COLUMN "confirmed_name_at" TIMESTAMPTZ(6),
  ADD COLUMN "name_review_required" BOOLEAN NOT NULL DEFAULT false;

-- SQL manual (Prisma não modela CHECK): o backend sanitiza e corta em 120; o banco garante o teto.
ALTER TABLE "prospecting"."leads"
  ADD CONSTRAINT "leads_confirmed_name_check" CHECK (confirmed_name IS NULL OR char_length(confirmed_name) BETWEEN 1 AND 120);
