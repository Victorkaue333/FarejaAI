-- Fase 1.4 (Agente D): contexto da organização para o prompt universal (ai.agent_configs) e carimbo de
-- versão por execução em ai.ai_runs. Só aditiva: nada é removido nem alterado de tipo.
-- CreateEnum
CREATE TYPE "core"."agent_config_status" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- AlterTable
ALTER TABLE "ai"."ai_runs" ADD COLUMN     "org_config_version" INTEGER,
ADD COLUMN     "prompt_meta" JSONB,
ADD COLUMN     "prompt_template_version" TEXT;

-- CreateTable
CREATE TABLE "ai"."agent_configs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "core"."agent_config_status" NOT NULL DEFAULT 'DRAFT',
    "config" JSONB NOT NULL DEFAULT '{}',
    "config_hash" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "completed_steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_user_id" UUID,
    "activated_by_user_id" UUID,
    "activated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_configs_organization_id_version_key" ON "ai"."agent_configs"("organization_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "agent_configs_single_active_key" ON "ai"."agent_configs"("organization_id") WHERE (status = 'ACTIVE'::core.agent_config_status);

-- CreateIndex
CREATE UNIQUE INDEX "agent_configs_single_draft_key" ON "ai"."agent_configs"("organization_id") WHERE (status = 'DRAFT'::core.agent_config_status);

-- CreateIndex
CREATE INDEX "ai_runs_organization_id_org_config_version_idx" ON "ai"."ai_runs"("organization_id", "org_config_version");

-- AddForeignKey
ALTER TABLE "ai"."agent_configs" ADD CONSTRAINT "agent_configs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."agent_configs" ADD CONSTRAINT "agent_configs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."agent_configs" ADD CONSTRAINT "agent_configs_activated_by_user_id_fkey" FOREIGN KEY ("activated_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- SQL manual (Prisma não modela CHECK nem trigger; ambos ficam fora do diff do migrate).
-- ===========================================================================

ALTER TABLE "ai"."agent_configs"
  ADD CONSTRAINT "agent_configs_version_check" CHECK (version >= 1),
  ADD CONSTRAINT "agent_configs_revision_check" CHECK (revision >= 1),
  ADD CONSTRAINT "agent_configs_activation_check" CHECK (status = 'DRAFT' OR activated_at IS NOT NULL);

-- Versões são histórico: nunca apagadas. Fora de DRAFT o conteúdo é imutável e o status só anda
-- DRAFT -> ACTIVE -> ARCHIVED (rollback = copiar uma versão para o rascunho, nunca reescrever a antiga).
CREATE FUNCTION "ai"."agent_configs_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ai.agent_configs: DELETE não permitido';
  END IF;
  IF NEW.organization_id <> OLD.organization_id OR NEW.version <> OLD.version THEN
    RAISE EXCEPTION 'ai.agent_configs: organization_id e version são imutáveis';
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.config IS DISTINCT FROM OLD.config OR NEW.config_hash <> OLD.config_hash
      OR NEW.completed_steps IS DISTINCT FROM OLD.completed_steps OR NEW.revision <> OLD.revision) THEN
    RAISE EXCEPTION 'ai.agent_configs: versão % (%) é imutável', OLD.version, OLD.status;
  END IF;
  IF NOT (NEW.status = OLD.status
      OR (OLD.status = 'DRAFT' AND NEW.status = 'ACTIVE')
      OR (OLD.status = 'ACTIVE' AND NEW.status = 'ARCHIVED')) THEN
    RAISE EXCEPTION 'ai.agent_configs: transição % -> % não permitida', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "agent_configs_guard" BEFORE UPDATE OR DELETE ON "ai"."agent_configs"
  FOR EACH ROW EXECUTE FUNCTION "ai"."agent_configs_guard"();
CREATE TRIGGER "agent_configs_no_truncate" BEFORE TRUNCATE ON "ai"."agent_configs"
  FOR EACH STATEMENT EXECUTE FUNCTION "core"."forbid_mutation"();
