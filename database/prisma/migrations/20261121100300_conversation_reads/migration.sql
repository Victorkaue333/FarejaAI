-- Marca de leitura por pessoa (FR-MSG-001: não lidas na lista de Conversas). Aditiva: coluna nula em
-- messaging.conversation_members; nenhum dado existente é alterado ou removido. Não toca em conversations
-- (updated_at ordena a lista pela última atividade e não deve mudar ao abrir a conversa).

-- AlterTable
ALTER TABLE "messaging"."conversation_members" ADD COLUMN     "last_read_at" TIMESTAMPTZ(6);
