-- ADR-04 (complemento 2): alerta "nome a confirmar". Migration própria: o valor novo de enum não é
-- usado na mesma transação em que é criado (restrição do PostgreSQL para ALTER TYPE ... ADD VALUE).
ALTER TYPE "core"."notification_type" ADD VALUE 'NAME_REVIEW';
