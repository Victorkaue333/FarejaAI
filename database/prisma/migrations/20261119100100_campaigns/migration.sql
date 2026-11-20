-- Campanha diária (FR-CAMP-001/002/003). Aditiva: colunas novas com padrão, valor novo em ai_run_kind
-- (não usado nesta migration), CHECKs só sobre as colunas novas. Nenhum dado existente é alterado ou removido.

-- AlterEnum (não usado na mesma transação)
ALTER TYPE "core"."ai_run_kind" ADD VALUE 'CAMPAIGN_DRAFT';

-- AlterTable: configuração da campanha
ALTER TABLE "crm"."campaigns"
    ADD COLUMN "filters" JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN "per_niche_limit" INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN "daily_cap" INTEGER NOT NULL DEFAULT 20,
    ADD COLUMN "send_windows" JSONB NOT NULL DEFAULT '[{"start":540,"end":720},{"start":840,"end":1080}]',
    ADD COLUMN "min_interval_seconds" INTEGER NOT NULL DEFAULT 180,
    ADD COLUMN "send_mode" TEXT NOT NULL DEFAULT 'AUTO',
    ADD COLUMN "recontact_days" INTEGER NOT NULL DEFAULT 30,
    ADD COLUMN "max_daily_failures" INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN "legal_basis_note" TEXT,
    ADD COLUMN "paused_at" TIMESTAMPTZ(6),
    ADD COLUMN "pause_reason" TEXT,
    ADD COLUMN "resumed_at" TIMESTAMPTZ(6);

ALTER TABLE "crm"."campaigns"
  ADD CONSTRAINT "campaigns_daily_config_check"
    CHECK (per_niche_limit BETWEEN 1 AND 50
       AND daily_cap BETWEEN 1 AND 200
       AND min_interval_seconds BETWEEN 60 AND 86400
       AND recontact_days BETWEEN 1 AND 3650
       AND max_daily_failures BETWEEN 1 AND 100
       AND send_mode IN ('AUTO', 'MANUAL')
       AND jsonb_typeof(send_windows) = 'array'
       AND jsonb_typeof(filters) = 'object');

-- AlterTable: rascunho, aprovação e envio por lead
ALTER TABLE "crm"."campaign_leads"
    ADD COLUMN "niche" TEXT,
    ADD COLUMN "draft_source" TEXT,
    ADD COLUMN "needs_review" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "review_notes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "approved_by_user_id" UUID,
    ADD COLUMN "approved_at" TIMESTAMPTZ(6),
    ADD COLUMN "message_id" UUID,
    ADD COLUMN "sent_at" TIMESTAMPTZ(6),
    ADD COLUMN "sent_manually" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "failure_code" TEXT;

-- Aprovado ou enviado só com aprovação humana registrada; enviado sempre com horário.
ALTER TABLE "crm"."campaign_leads"
  ADD CONSTRAINT "campaign_leads_approval_check"
    CHECK ((status NOT IN ('APPROVED', 'SENT') OR (approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL))
       AND (status <> 'SENT' OR sent_at IS NOT NULL)
       AND (draft_source IS NULL OR draft_source IN ('AI', 'TEMPLATE')));

-- CreateIndex
CREATE INDEX "campaign_leads_organization_id_status_sent_at_idx" ON "crm"."campaign_leads"("organization_id", "status", "sent_at");

-- AddForeignKey
ALTER TABLE "crm"."campaign_leads" ADD CONSTRAINT "campaign_leads_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "crm"."campaign_leads" ADD CONSTRAINT "campaign_leads_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messaging"."messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
