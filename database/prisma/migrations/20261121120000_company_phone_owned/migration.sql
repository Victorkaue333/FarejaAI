-- Telefone digitado por humano no CRM (PATCH /v1/leads/{id}/phone) vira dado próprio: não vence com o conteúdo
-- da Google/Maps. Aditiva: coluna nula em prospecting.companies; nenhum dado existente é alterado ou removido.

-- AlterTable
ALTER TABLE "prospecting"."companies" ADD COLUMN     "phone_owned_at" TIMESTAMPTZ(6);
