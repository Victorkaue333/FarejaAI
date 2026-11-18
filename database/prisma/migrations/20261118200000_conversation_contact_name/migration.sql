-- ADR-04 (complemento): nome do contato informado pelo próprio cliente no canal (dado próprio, não Google).
-- Aditiva: coluna nula, sem default, sem reescrita de linhas.
ALTER TABLE "messaging"."conversations" ADD COLUMN "contact_name" TEXT;

-- SQL manual (Prisma não modela CHECK): o backend já sanitiza e corta em 120; o banco só garante o teto.
ALTER TABLE "messaging"."conversations"
  ADD CONSTRAINT "conversations_contact_name_check" CHECK (contact_name IS NULL OR char_length(contact_name) BETWEEN 1 AND 120);
