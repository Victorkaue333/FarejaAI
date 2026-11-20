-- Documentos comerciais (FR-ADMIN-004, FR-CRM-004/005/006). Aditiva: tabelas novas e colunas nulas em crm.proposals;
-- nenhum dado existente é alterado ou removido. Contrato emitido nunca é apagado; versões emitidas são imutáveis.

-- CreateEnum
CREATE TYPE "core"."contract_status" AS ENUM ('DRAFT', 'ISSUED', 'SIGNED', 'CANCELLED');

-- AlterTable
ALTER TABLE "crm"."proposals" ADD COLUMN     "details" JSONB,
ADD COLUMN     "number" TEXT,
ADD COLUMN     "sent_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "core"."organization_brands" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "legal_name" TEXT,
    "trade_name" TEXT,
    "tax_id" TEXT,
    "city" TEXT,
    "state" CHAR(2),
    "email" TEXT,
    "whatsapp" TEXT,
    "website" TEXT,
    "pix_key" TEXT,
    "primary_color" TEXT NOT NULL DEFAULT '#1F6F5C',
    "logo" BYTEA,
    "logo_mime" TEXT,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."document_sequences" (
    "organization_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last_value" INTEGER NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("organization_id","kind","year")
);

-- CreateTable
CREATE TABLE "crm"."contracts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "status" "core"."contract_status" NOT NULL DEFAULT 'DRAFT',
    "fields" JSONB NOT NULL,
    "current_version" INTEGER NOT NULL DEFAULT 0,
    "signed_pdf" BYTEA,
    "signed_pdf_sha256" CHAR(64),
    "signed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."contract_versions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "fields" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "pdf_sha256" CHAR(64) NOT NULL,
    "issued_by_user_id" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organization_brands_organization_id_key" ON "core"."organization_brands"("organization_id");

-- CreateIndex
CREATE INDEX "contracts_organization_id_status_updated_at_idx" ON "crm"."contracts"("organization_id", "status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "contracts_lead_id_idx" ON "crm"."contracts"("lead_id");

-- CreateIndex
CREATE INDEX "contracts_proposal_id_idx" ON "crm"."contracts"("proposal_id");

-- CreateIndex
CREATE UNIQUE INDEX "contracts_organization_id_number_key" ON "crm"."contracts"("organization_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "contract_versions_contract_id_version_key" ON "crm"."contract_versions"("contract_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "proposals_organization_id_number_key" ON "crm"."proposals"("organization_id", "number");

-- AddForeignKey
ALTER TABLE "core"."organization_brands" ADD CONSTRAINT "organization_brands_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."document_sequences" ADD CONSTRAINT "document_sequences_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."contracts" ADD CONSTRAINT "contracts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."contracts" ADD CONSTRAINT "contracts_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "crm"."proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."contract_versions" ADD CONSTRAINT "contract_versions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."contract_versions" ADD CONSTRAINT "contract_versions_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "crm"."contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Regras além do Prisma
ALTER TABLE "core"."organization_brands"
  ADD CONSTRAINT "organization_brands_check"
  CHECK ("primary_color" ~ '^#[0-9A-Fa-f]{6}$'
     AND ("logo" IS NULL) = ("logo_mime" IS NULL)
     AND ("logo_mime" IS NULL OR "logo_mime" IN ('image/png', 'image/jpeg'))
     AND ("logo" IS NULL OR octet_length("logo") <= 1048576)
     AND ("tax_id" IS NULL OR "tax_id" ~ '^([0-9]{11}|[0-9]{14})$')
     AND ("website" IS NULL OR "website" ~ '^https?://'));

ALTER TABLE "crm"."document_sequences"
  ADD CONSTRAINT "document_sequences_check" CHECK ("kind" IN ('PROP', 'CONT') AND "last_value" >= 1);

ALTER TABLE "crm"."contracts"
  ADD CONSTRAINT "contracts_check"
  CHECK ("current_version" >= 0
     AND ("status" IN ('DRAFT', 'CANCELLED') OR "current_version" >= 1)
     AND (("signed_pdf" IS NULL) = ("signed_pdf_sha256" IS NULL))
     AND ("status" <> 'CANCELLED' OR "cancelled_at" IS NOT NULL));

ALTER TABLE "crm"."contract_versions"
  ADD CONSTRAINT "contract_versions_check" CHECK ("version" >= 1 AND "pdf_sha256" ~ '^[0-9a-f]{64}$');

-- Versão emitida é imutável: nem UPDATE nem DELETE.
CREATE FUNCTION "crm"."contract_versions_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'contract_versions é append-only (versão emitida de contrato é imutável)';
END;
$$;
CREATE TRIGGER "contract_versions_immutable"
  BEFORE UPDATE OR DELETE ON "crm"."contract_versions"
  FOR EACH ROW EXECUTE FUNCTION "crm"."contract_versions_immutable"();

-- Contrato emitido (ou já emitido alguma vez) nunca é apagado.
CREATE FUNCTION "crm"."contracts_no_delete_issued"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."current_version" > 0 THEN
    RAISE EXCEPTION 'contrato emitido não pode ser apagado';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "contracts_no_delete_issued"
  BEFORE DELETE ON "crm"."contracts"
  FOR EACH ROW EXECUTE FUNCTION "crm"."contracts_no_delete_issued"();
