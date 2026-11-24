-- Favoritas, arquivadas e "apagar para mim" em Conversas (FR-MSG-005, 2026-11-24). Aditiva: duas colunas
-- nulas por pessoa em messaging.conversation_members e uma tabela nova; nenhum dado existente é alterado ou
-- removido. Apagar mensagem só esconde da pessoa: a linha de messaging.messages fica (histórico, opt-out,
-- motor de decisão e auditoria continuam lendo).

-- AlterTable
ALTER TABLE "messaging"."conversation_members" ADD COLUMN     "favorited_at" TIMESTAMPTZ(6),
ADD COLUMN     "archived_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "messaging"."message_hides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "hidden_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_hides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "message_hides_message_id_user_id_key" ON "messaging"."message_hides"("message_id", "user_id");

-- CreateIndex
CREATE INDEX "message_hides_user_id_idx" ON "messaging"."message_hides"("user_id");

-- AddForeignKey
ALTER TABLE "messaging"."message_hides" ADD CONSTRAINT "message_hides_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."message_hides" ADD CONSTRAINT "message_hides_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messaging"."messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."message_hides" ADD CONSTRAINT "message_hides_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
