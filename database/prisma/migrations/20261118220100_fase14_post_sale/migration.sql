-- Fase 1.4 (B3, pós-venda). Só aditiva. Os valores novos de handoff_reason não são usados nesta
-- migration (restrição do PostgreSQL para ALTER TYPE ... ADD VALUE na mesma transação).
ALTER TYPE "core"."handoff_reason" ADD VALUE 'POST_SALE';
ALTER TYPE "core"."handoff_reason" ADD VALUE 'AMBIGUOUS_CONTACT';

-- CreateEnum
CREATE TYPE "core"."conversation_purpose" AS ENUM ('PROSPECTING', 'POST_SALE');

-- AlterTable
ALTER TABLE "messaging"."conversations" ADD COLUMN "purpose" "core"."conversation_purpose" NOT NULL DEFAULT 'PROSPECTING';

-- CreateIndex
CREATE INDEX "conversations_organization_id_channel_contact_address_idx" ON "messaging"."conversations"("organization_id", "channel", "contact_address");
