-- FR-LEAD-006 (importação de leads por CSV). Aditiva: tabela nova de lotes, coluna nula em lead_sources e
-- expires_at de lead_sources passa a aceitar nulo (dado próprio do usuário não tem a retenção da Places).
-- Nenhum dado existente é alterado ou removido.

-- AlterTable
ALTER TABLE "prospecting"."lead_sources" ADD COLUMN     "lead_import_id" UUID,
ALTER COLUMN "expires_at" DROP NOT NULL;

-- CreateTable
CREATE TABLE "prospecting"."lead_imports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "created_by_user_id" UUID,
    "fingerprint" CHAR(64) NOT NULL,
    "row_count" INTEGER NOT NULL,
    "report" JSONB,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lead_imports_organization_id_fingerprint_key" ON "prospecting"."lead_imports"("organization_id", "fingerprint");

-- AddForeignKey
ALTER TABLE "prospecting"."lead_sources" ADD CONSTRAINT "lead_sources_lead_import_id_fkey" FOREIGN KEY ("lead_import_id") REFERENCES "prospecting"."lead_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."lead_imports" ADD CONSTRAINT "lead_imports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
