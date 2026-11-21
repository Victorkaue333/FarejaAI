-- Alertas no WhatsApp pessoal do dono e follow-up de campanha (2026-11-21). Aditiva: valor novo em notification_type
-- (não usado nesta migration), coluna nova com padrão em crm.campaigns e três tabelas novas. Nenhum dado existente
-- é alterado ou removido.

-- AlterEnum (não usado na mesma transação)
ALTER TYPE "core"."notification_type" ADD VALUE 'OWNER_ALERT';

-- AlterTable
ALTER TABLE "crm"."campaigns" ADD COLUMN "followup_after_business_days" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "crm"."campaigns"
  ADD CONSTRAINT "campaigns_followup_days_check" CHECK (followup_after_business_days BETWEEN 0 AND 10);

-- CreateTable
CREATE TABLE "core"."alert_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "phone_e164" TEXT,
    "events" TEXT[] DEFAULT ARRAY['PURCHASE_INTENT', 'HUMAN_REQUESTED', 'PROPOSAL_ACCEPTED', 'CAMPAIGN_REPLY']::TEXT[],
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "alert_settings_phone_check" CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+55[1-9]{2}9[0-9]{8}$'),
    CONSTRAINT "alert_settings_events_check" CHECK (
      events <@ ARRAY['PURCHASE_INTENT', 'HUMAN_REQUESTED', 'PROPOSAL_ACCEPTED', 'CAMPAIGN_REPLY']::TEXT[])
);

-- CreateTable
CREATE TABLE "messaging"."alert_deliveries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "conversation_id" UUID,
    "source_key" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "external_message_id" TEXT,
    "failure_code" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "alert_deliveries_check" CHECK (
      event IN ('PURCHASE_INTENT', 'HUMAN_REQUESTED', 'PROPOSAL_ACCEPTED', 'CAMPAIGN_REPLY', 'TEST')
      AND status IN ('SENDING', 'SENT', 'FAILED', 'OUTCOME_UNKNOWN', 'BELL_ONLY', 'RATE_LIMITED'))
);

-- CreateTable
CREATE TABLE "crm"."campaign_followups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "campaign_lead_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFTED',
    "draft_text" TEXT NOT NULL,
    "edited_text" TEXT,
    "draft_source" TEXT NOT NULL,
    "needs_review" BOOLEAN NOT NULL DEFAULT true,
    "review_notes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "due_on" TEXT NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "message_id" UUID,
    "sent_at" TIMESTAMPTZ(6),
    "failure_code" TEXT,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_followups_pkey" PRIMARY KEY ("id"),
    -- Aprovado ou enviado só com aprovação humana registrada; enviado sempre com horário.
    CONSTRAINT "campaign_followups_check" CHECK (
      status IN ('DRAFTED', 'APPROVED', 'SENT', 'FAILED', 'CANCELLED', 'DISCARDED')
      AND draft_source IN ('AI', 'TEMPLATE')
      AND (status NOT IN ('APPROVED', 'SENT') OR (approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL))
      AND (status <> 'SENT' OR sent_at IS NOT NULL)
      AND due_on ~ '^\d{4}-\d{2}-\d{2}$')
);

-- CreateIndex
CREATE UNIQUE INDEX "alert_settings_organization_id_key" ON "core"."alert_settings"("organization_id");
CREATE UNIQUE INDEX "alert_deliveries_organization_id_source_key_key" ON "messaging"."alert_deliveries"("organization_id", "source_key");
CREATE INDEX "alert_deliveries_organization_id_created_at_idx" ON "messaging"."alert_deliveries"("organization_id", "created_at");
CREATE INDEX "alert_deliveries_organization_id_conversation_id_event_created_at_idx" ON "messaging"."alert_deliveries"("organization_id", "conversation_id", "event", "created_at");
CREATE INDEX "alert_deliveries_external_message_id_idx" ON "messaging"."alert_deliveries"("external_message_id");
CREATE UNIQUE INDEX "campaign_followups_campaign_lead_id_key" ON "crm"."campaign_followups"("campaign_lead_id");
CREATE UNIQUE INDEX "campaign_followups_organization_id_lead_id_key" ON "crm"."campaign_followups"("organization_id", "lead_id");
CREATE INDEX "campaign_followups_organization_id_status_sent_at_idx" ON "crm"."campaign_followups"("organization_id", "status", "sent_at");
CREATE INDEX "campaign_followups_campaign_id_status_idx" ON "crm"."campaign_followups"("campaign_id", "status");

-- AddForeignKey
ALTER TABLE "core"."alert_settings" ADD CONSTRAINT "alert_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "messaging"."alert_deliveries" ADD CONSTRAINT "alert_deliveries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "crm"."campaign_followups" ADD CONSTRAINT "campaign_followups_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "crm"."campaign_followups" ADD CONSTRAINT "campaign_followups_campaign_lead_id_fkey" FOREIGN KEY ("campaign_lead_id") REFERENCES "crm"."campaign_leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
