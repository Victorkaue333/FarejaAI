-- Fase 1.4 (B1/B2): resultado de envio desconhecido vai para revisão humana. Só ADD VALUE (aditivo);
-- os valores novos não são usados nesta transação (restrição do ALTER TYPE ... ADD VALUE).
ALTER TYPE "core"."message_status" ADD VALUE 'OUTCOME_UNKNOWN';
ALTER TYPE "core"."notification_type" ADD VALUE 'SEND_REVIEW';
