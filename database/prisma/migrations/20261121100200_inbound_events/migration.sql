-- Fase 1.4 (cenários de entrada, agente 2): mensagem de número sem lead vira notificação para o humano
-- (sem criar lead). Só ADD VALUE (aditivo); o valor não é usado nesta transação.
ALTER TYPE "core"."notification_type" ADD VALUE 'UNKNOWN_CONTACT';
