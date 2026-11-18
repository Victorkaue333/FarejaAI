-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "ai";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "core";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "crm";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "messaging";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "prospecting";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "studio";

-- CreateEnum
CREATE TYPE "core"."lead_status" AS ENUM ('NEW', 'RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED', 'CONTACTED', 'REPLIED', 'INTERESTED', 'PROPOSAL', 'WON', 'LOST', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "core"."conversation_state" AS ENUM ('AI_ACTIVE', 'AUTOMATION_PAUSED', 'HUMAN_PENDING', 'HUMAN_ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "core"."agent_action" AS ENUM ('RESPOND', 'WAIT', 'HANDOFF', 'STOP');

-- CreateEnum
CREATE TYPE "core"."handoff_reason" AS ENUM ('REQUESTED_BY_CONTACT', 'PURCHASE_INTENT', 'LOW_CONFIDENCE', 'POLICY_BLOCK', 'AI_UNAVAILABLE', 'MANUAL');

-- CreateEnum
CREATE TYPE "core"."handoff_state" AS ENUM ('PENDING', 'ACCEPTED', 'RETURNED_TO_AI', 'CANCELLED');

-- CreateEnum
CREATE TYPE "core"."trigger_kind" AS ENUM ('SYSTEM', 'USER');

-- CreateEnum
CREATE TYPE "core"."search_run_status" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'BUDGET_EXCEEDED');

-- CreateEnum
CREATE TYPE "core"."prospecting_status" AS ENUM ('NEW', 'LEAD_SAVED', 'CONTACTED', 'IN_NEGOTIATION', 'PROPOSAL_REJECTED', 'CLIENT', 'DO_NOT_CONTACT');

-- CreateEnum
CREATE TYPE "core"."exclusion_reason" AS ENUM ('ALREADY_LEAD', 'ALREADY_CONTACTED', 'IN_NEGOTIATION', 'PROPOSAL_REJECTED', 'CLIENT', 'DO_NOT_CONTACT');

-- CreateEnum
CREATE TYPE "core"."match_method" AS ENUM ('PLACE_ID', 'CNPJ', 'DOMAIN_PHONE', 'NAME_ADDRESS', 'NONE');

-- CreateEnum
CREATE TYPE "core"."match_confidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW', 'NONE');

-- CreateEnum
CREATE TYPE "core"."membership_role" AS ENUM ('owner', 'admin', 'sales', 'viewer');

-- CreateEnum
CREATE TYPE "core"."channel" AS ENUM ('SIMULATED', 'WHATSAPP', 'EMAIL', 'PHONE');

-- CreateEnum
CREATE TYPE "core"."legal_basis" AS ENUM ('CONSENT', 'LEGITIMATE_INTEREST', 'CONTRACT');

-- CreateEnum
CREATE TYPE "core"."permission_status" AS ENUM ('GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "core"."suppression_source" AS ENUM ('CONTACT_REQUEST', 'AI_CLASSIFICATION_CONFIRMED', 'USER_ACTION');

-- CreateEnum
CREATE TYPE "core"."lost_reason" AS ENUM ('PROPOSAL_REJECTED', 'NO_INTEREST', 'NO_RESPONSE', 'NOT_A_FIT', 'DUPLICATE', 'OTHER');

-- CreateEnum
CREATE TYPE "core"."match_review_status" AS ENUM ('PENDING', 'CONFIRMED_SAME', 'CONFIRMED_DIFFERENT');

-- CreateEnum
CREATE TYPE "core"."opportunity_stage" AS ENUM ('INTERESTED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "core"."stage_history_kind" AS ENUM ('LEAD_STATUS', 'OPPORTUNITY_STAGE');

-- CreateEnum
CREATE TYPE "core"."activity_type" AS ENUM ('CALL', 'MEETING', 'EMAIL', 'TASK', 'OTHER');

-- CreateEnum
CREATE TYPE "core"."proposal_status" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "core"."campaign_status" AS ENUM ('DRAFT', 'APPROVED', 'SCHEDULED', 'RUNNING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "core"."campaign_lead_status" AS ENUM ('PENDING_DRAFT', 'DRAFTED', 'APPROVED', 'REJECTED', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "core"."message_direction" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "core"."message_author_kind" AS ENUM ('CONTACT', 'AGENT', 'HUMAN', 'SYSTEM');

-- CreateEnum
CREATE TYPE "core"."message_status" AS ENUM ('RECEIVED', 'DRAFT', 'QUEUED', 'SENT', 'DELIVERED', 'FAILED');

-- CreateEnum
CREATE TYPE "core"."delivery_status" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED');

-- CreateEnum
CREATE TYPE "core"."conversation_member_role" AS ENUM ('ASSIGNEE', 'OBSERVER');

-- CreateEnum
CREATE TYPE "core"."notification_type" AS ENUM ('HANDOFF', 'AI_UNAVAILABLE', 'QUEUE_FAILURE');

-- CreateEnum
CREATE TYPE "core"."ai_run_kind" AS ENUM ('CLASSIFY', 'SUGGEST_REPLY', 'SIMULATION');

-- CreateEnum
CREATE TYPE "core"."ai_run_status" AS ENUM ('SUCCEEDED', 'INVALID_OUTPUT', 'FAILED');

-- CreateEnum
CREATE TYPE "core"."knowledge_document_kind" AS ENUM ('PLAYBOOK', 'FAQ', 'SERVICE', 'POLICY');

-- CreateEnum
CREATE TYPE "core"."index_status" AS ENUM ('PENDING', 'INDEXED', 'FAILED');

-- CreateEnum
CREATE TYPE "core"."client_site_status" AS ENUM ('DRAFT', 'IN_PROGRESS', 'DELIVERED', 'CANCELLED');

-- CreateTable
CREATE TABLE "core"."organizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "commercial_name" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "password_hash" TEXT,
    "message_signature" TEXT,
    "deactivated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token_hash" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "last_seen_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."memberships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "core"."membership_role" NOT NULL,
    "invited_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."audit_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID,
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT,
    "request_id" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."domain_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "idempotency_key" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."app_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "auto_reply_enabled" BOOLEAN NOT NULL DEFAULT false,
    "ai_confidence_threshold" DECIMAL(4,3),
    "max_calls_per_search" INTEGER,
    "daily_call_limit" INTEGER,
    "places_price_table" JSONB,
    "places_price_table_version" TEXT,
    "service_catalog" JSONB NOT NULL DEFAULT '[]',
    "commercial_identity" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."contact_permissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "channel" "core"."channel" NOT NULL,
    "normalized_contact" TEXT NOT NULL,
    "status" "core"."permission_status" NOT NULL DEFAULT 'GRANTED',
    "legal_basis" "core"."legal_basis" NOT NULL,
    "evidence" TEXT NOT NULL,
    "evidence_type" TEXT,
    "recorded_by_user_id" UUID,
    "valid_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."contact_suppressions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "channel" "core"."channel",
    "normalized_contact" TEXT,
    "company_id" UUID,
    "lead_id" UUID,
    "source" "core"."suppression_source" NOT NULL,
    "reason" TEXT,
    "created_by_user_id" UUID,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_user_id" UUID,
    "revoke_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospecting"."search_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "created_by_user_id" UUID,
    "segment" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "radius_m" INTEGER NOT NULL,
    "max_calls" INTEGER NOT NULL,
    "calls_planned" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "field_mask" TEXT[],
    "estimated_cost_amount" DECIMAL(12,4),
    "estimated_cost_currency" CHAR(3),
    "price_table_version" TEXT,
    "estimate_expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "core"."search_run_status",
    "confirmed_at" TIMESTAMPTZ(6),
    "idempotency_key" TEXT,
    "calls_made" INTEGER NOT NULL DEFAULT 0,
    "candidates_count" INTEGER NOT NULL DEFAULT 0,
    "new_count" INTEGER NOT NULL DEFAULT 0,
    "filtered_count" INTEGER NOT NULL DEFAULT 0,
    "uncertain_count" INTEGER NOT NULL DEFAULT 0,
    "filtered_by_reason" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospecting"."search_run_results" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "search_run_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "is_new" BOOLEAN NOT NULL,
    "exclusion_reason" "core"."exclusion_reason",
    "match_method" "core"."match_method" NOT NULL,
    "match_confidence" "core"."match_confidence" NOT NULL,
    "score" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_run_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospecting"."companies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "place_id" TEXT,
    "cnpj" CHAR(14),
    "normalized_domain" TEXT,
    "normalized_phone" TEXT,
    "normalized_name_address_key" TEXT,
    "display_name" TEXT,
    "formatted_address" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "business_status" TEXT,
    "fetched_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "website_uri" TEXT,
    "national_phone_number" TEXT,
    "rating" DECIMAL(2,1),
    "user_rating_count" INTEGER,
    "photo_count" INTEGER,
    "details_fetched_at" TIMESTAMPTZ(6),
    "details_expires_at" TIMESTAMPTZ(6),
    "has_website" BOOLEAN,
    "website_is_social_only" BOOLEAN,
    "has_phone" BOOLEAN,
    "website_reachable" BOOLEAN,
    "website_checked_at" TIMESTAMPTZ(6),
    "score" INTEGER,
    "score_breakdown" JSONB,
    "rules_version" TEXT,
    "prospecting_status" "core"."prospecting_status" NOT NULL DEFAULT 'NEW',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospecting"."company_match_reviews" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "search_run_id" UUID,
    "candidate_company_id" UUID,
    "candidate_data" JSONB NOT NULL,
    "suspected_company_id" UUID NOT NULL,
    "method" "core"."match_method" NOT NULL,
    "confidence" "core"."match_confidence" NOT NULL,
    "status" "core"."match_review_status" NOT NULL DEFAULT 'PENDING',
    "decided_by_user_id" UUID,
    "decided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_match_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospecting"."lead_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "search_run_id" UUID,
    "source" TEXT NOT NULL DEFAULT 'google_places',
    "place_id" TEXT,
    "fields_requested" TEXT[],
    "fetched_at" TIMESTAMPTZ(6) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospecting"."leads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "imported_from_run_id" UUID,
    "status" "core"."lead_status" NOT NULL DEFAULT 'NEW',
    "lost_reason" "core"."lost_reason",
    "lost_note" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "owner_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."opportunities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "owner_user_id" UUID,
    "title" TEXT NOT NULL,
    "stage" "core"."opportunity_stage" NOT NULL DEFAULT 'INTERESTED',
    "expected_value" DECIMAL(12,2),
    "currency" CHAR(3),
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "opportunities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."stage_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "opportunity_id" UUID,
    "kind" "core"."stage_history_kind" NOT NULL,
    "from_value" TEXT,
    "to_value" TEXT NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stage_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."activities" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "type" "core"."activity_type" NOT NULL,
    "author_user_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "due_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID,
    "opportunity_id" UUID,
    "author_user_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."lead_scores" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "score_breakdown" JSONB NOT NULL,
    "rules_version" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."lead_qualifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "signals" JSONB NOT NULL DEFAULT '{}',
    "seller_notes" TEXT,
    "service_opportunities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "qualified_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_qualifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."proposals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'BRL',
    "valid_until" TIMESTAMPTZ(6),
    "status" "core"."proposal_status" NOT NULL DEFAULT 'DRAFT',
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."campaigns" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "channel" "core"."channel" NOT NULL,
    "playbook_document_id" UUID,
    "status" "core"."campaign_status" NOT NULL DEFAULT 'DRAFT',
    "created_by_user_id" UUID,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "scheduled_at" TIMESTAMPTZ(6),
    "window_start_minute" INTEGER,
    "window_end_minute" INTEGER,
    "rate_limit_per_hour" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."campaign_leads" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "status" "core"."campaign_lead_status" NOT NULL DEFAULT 'PENDING_DRAFT',
    "draft_text" TEXT,
    "edited_text" TEXT,
    "ai_run_id" UUID,
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging"."conversations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "channel" "core"."channel" NOT NULL,
    "contact_address" TEXT,
    "state" "core"."conversation_state" NOT NULL DEFAULT 'AI_ACTIVE',
    "assignee_user_id" UUID,
    "auto_reply_enabled" BOOLEAN NOT NULL DEFAULT false,
    "is_simulated" BOOLEAN NOT NULL DEFAULT false,
    "last_inbound_at" TIMESTAMPTZ(6),
    "last_outbound_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging"."conversation_members" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "core"."conversation_member_role" NOT NULL DEFAULT 'OBSERVER',
    "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging"."messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "channel" "core"."channel" NOT NULL,
    "direction" "core"."message_direction" NOT NULL,
    "author_kind" "core"."message_author_kind" NOT NULL,
    "author_user_id" UUID,
    "body" TEXT NOT NULL,
    "external_message_id" TEXT,
    "status" "core"."message_status" NOT NULL,
    "decided_action" "core"."agent_action",
    "ai_run_id" UUID,
    "is_simulated" BOOLEAN NOT NULL DEFAULT false,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging"."notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "core"."notification_type" NOT NULL,
    "resource_type" TEXT,
    "resource_id" UUID,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging"."handoffs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "reason" "core"."handoff_reason" NOT NULL,
    "triggered_by_kind" "core"."trigger_kind" NOT NULL,
    "triggered_by_user_id" UUID,
    "summary" VARCHAR(1000) NOT NULL,
    "summary_ai_generated" BOOLEAN NOT NULL DEFAULT false,
    "context" JSONB NOT NULL DEFAULT '{}',
    "assignee_user_id" UUID,
    "state" "core"."handoff_state" NOT NULL DEFAULT 'PENDING',
    "accepted_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messaging"."delivery_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "external_event_id" TEXT,
    "status" "core"."delivery_status" NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai"."ai_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "kind" "core"."ai_run_kind" NOT NULL,
    "conversation_id" UUID,
    "model" TEXT NOT NULL,
    "schema_version" TEXT,
    "playbook_version" INTEGER,
    "input" JSONB NOT NULL,
    "output" JSONB,
    "status" "core"."ai_run_status" NOT NULL,
    "error" TEXT,
    "latency_ms" INTEGER,
    "decision" "core"."agent_action",
    "request_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai"."knowledge_documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "document_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" "core"."knowledge_document_kind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "index_version" TEXT,
    "index_status" "core"."index_status" NOT NULL DEFAULT 'PENDING',
    "author_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai"."training_scenarios" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "turns" JSONB NOT NULL,
    "expected_intent" TEXT,
    "expected_action" "core"."agent_action" NOT NULL,
    "is_critical" BOOLEAN NOT NULL DEFAULT false,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "training_scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio"."template_catalog" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "license" TEXT NOT NULL,
    "preview_url" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "template_catalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio"."client_sites" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "opportunity_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "company_name" TEXT NOT NULL,
    "status" "core"."client_site_status" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_sites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "core"."users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "core"."sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "core"."sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "core"."sessions"("expires_at");

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "core"."memberships"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organization_id_user_id_key" ON "core"."memberships"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_single_owner_key" ON "core"."memberships"("organization_id") WHERE (role = 'owner'::core.membership_role);

-- CreateIndex
CREATE INDEX "audit_log_organization_id_created_at_idx" ON "core"."audit_log"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_log_target_type_target_id_idx" ON "core"."audit_log"("target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "domain_events_idempotency_key_key" ON "core"."domain_events"("idempotency_key");

-- CreateIndex
CREATE INDEX "domain_events_unpublished_idx" ON "core"."domain_events"("created_at") WHERE (published_at IS NULL);

-- CreateIndex
CREATE INDEX "domain_events_organization_id_event_type_created_at_idx" ON "core"."domain_events"("organization_id", "event_type", "created_at");

-- CreateIndex
CREATE INDEX "domain_events_aggregate_type_aggregate_id_idx" ON "core"."domain_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE UNIQUE INDEX "app_settings_organization_id_key" ON "core"."app_settings"("organization_id");

-- CreateIndex
CREATE INDEX "contact_permissions_organization_id_lead_id_channel_created_idx" ON "core"."contact_permissions"("organization_id", "lead_id", "channel", "created_at" DESC);

-- CreateIndex
CREATE INDEX "contact_suppressions_organization_id_normalized_contact_idx" ON "core"."contact_suppressions"("organization_id", "normalized_contact");

-- CreateIndex
CREATE INDEX "contact_suppressions_company_id_idx" ON "core"."contact_suppressions"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "contact_suppressions_active_contact_key" ON "core"."contact_suppressions"("organization_id", "channel", "normalized_contact") WHERE (revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "contact_suppressions_active_company_key" ON "core"."contact_suppressions"("organization_id", "company_id") WHERE (revoked_at IS NULL AND normalized_contact IS NULL);

-- CreateIndex
CREATE INDEX "search_runs_organization_id_created_at_idx" ON "prospecting"."search_runs"("organization_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "search_runs_organization_id_id_key" ON "prospecting"."search_runs"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "search_runs_organization_id_idempotency_key_key" ON "prospecting"."search_runs"("organization_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "search_run_results_organization_id_company_id_idx" ON "prospecting"."search_run_results"("organization_id", "company_id");

-- CreateIndex
CREATE UNIQUE INDEX "search_run_results_search_run_id_company_id_key" ON "prospecting"."search_run_results"("search_run_id", "company_id");

-- CreateIndex
CREATE INDEX "companies_organization_id_normalized_domain_idx" ON "prospecting"."companies"("organization_id", "normalized_domain");

-- CreateIndex
CREATE INDEX "companies_organization_id_normalized_phone_idx" ON "prospecting"."companies"("organization_id", "normalized_phone");

-- CreateIndex
CREATE INDEX "companies_organization_id_normalized_name_address_key_idx" ON "prospecting"."companies"("organization_id", "normalized_name_address_key");

-- CreateIndex
CREATE INDEX "companies_organization_id_prospecting_status_idx" ON "prospecting"."companies"("organization_id", "prospecting_status");

-- CreateIndex
CREATE INDEX "companies_expires_at_idx" ON "prospecting"."companies"("expires_at");

-- CreateIndex
CREATE INDEX "companies_details_expires_at_idx" ON "prospecting"."companies"("details_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "companies_organization_id_id_key" ON "prospecting"."companies"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "companies_organization_id_place_id_key" ON "prospecting"."companies"("organization_id", "place_id");

-- CreateIndex
CREATE UNIQUE INDEX "companies_organization_id_cnpj_key" ON "prospecting"."companies"("organization_id", "cnpj");

-- CreateIndex
CREATE INDEX "company_match_reviews_organization_id_status_idx" ON "prospecting"."company_match_reviews"("organization_id", "status");

-- CreateIndex
CREATE INDEX "company_match_reviews_suspected_company_id_idx" ON "prospecting"."company_match_reviews"("suspected_company_id");

-- CreateIndex
CREATE INDEX "lead_sources_organization_id_company_id_idx" ON "prospecting"."lead_sources"("organization_id", "company_id");

-- CreateIndex
CREATE INDEX "lead_sources_search_run_id_idx" ON "prospecting"."lead_sources"("search_run_id");

-- CreateIndex
CREATE INDEX "lead_sources_expires_at_idx" ON "prospecting"."lead_sources"("expires_at");

-- CreateIndex
CREATE INDEX "leads_organization_id_status_updated_at_idx" ON "prospecting"."leads"("organization_id", "status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "leads_tags_idx" ON "prospecting"."leads" USING GIN ("tags");

-- CreateIndex
CREATE INDEX "leads_owner_user_id_idx" ON "prospecting"."leads"("owner_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "leads_organization_id_id_key" ON "prospecting"."leads"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leads_organization_id_company_id_key" ON "prospecting"."leads"("organization_id", "company_id");

-- CreateIndex
CREATE INDEX "opportunities_organization_id_stage_updated_at_idx" ON "crm"."opportunities"("organization_id", "stage", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "opportunities_lead_id_idx" ON "crm"."opportunities"("lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "opportunities_organization_id_id_key" ON "crm"."opportunities"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stage_history_lead_id_created_at_idx" ON "crm"."stage_history"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "stage_history_opportunity_id_created_at_idx" ON "crm"."stage_history"("opportunity_id", "created_at");

-- CreateIndex
CREATE INDEX "activities_opportunity_id_occurred_at_idx" ON "crm"."activities"("opportunity_id", "occurred_at");

-- CreateIndex
CREATE INDEX "notes_lead_id_created_at_idx" ON "crm"."notes"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "notes_opportunity_id_created_at_idx" ON "crm"."notes"("opportunity_id", "created_at");

-- CreateIndex
CREATE INDEX "lead_scores_lead_id_created_at_idx" ON "crm"."lead_scores"("lead_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "lead_qualifications_lead_id_created_at_idx" ON "crm"."lead_qualifications"("lead_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "proposals_opportunity_id_idx" ON "crm"."proposals"("opportunity_id");

-- CreateIndex
CREATE INDEX "campaigns_organization_id_status_idx" ON "crm"."campaigns"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_organization_id_id_key" ON "crm"."campaigns"("organization_id", "id");

-- CreateIndex
CREATE INDEX "campaign_leads_lead_id_idx" ON "crm"."campaign_leads"("lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_leads_campaign_id_lead_id_key" ON "crm"."campaign_leads"("campaign_id", "lead_id");

-- CreateIndex
CREATE INDEX "conversations_organization_id_state_updated_at_idx" ON "messaging"."conversations"("organization_id", "state", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "conversations_lead_id_idx" ON "messaging"."conversations"("lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_organization_id_id_key" ON "messaging"."conversations"("organization_id", "id");

-- CreateIndex
CREATE INDEX "conversation_members_user_id_idx" ON "messaging"."conversation_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_members_conversation_id_user_id_key" ON "messaging"."conversation_members"("conversation_id", "user_id");

-- CreateIndex
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messaging"."messages"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "messages_organization_id_channel_external_message_id_key" ON "messaging"."messages"("organization_id", "channel", "external_message_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "messaging"."notifications"("user_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "handoffs_organization_id_state_created_at_idx" ON "messaging"."handoffs"("organization_id", "state", "created_at" DESC);

-- CreateIndex
CREATE INDEX "handoffs_conversation_id_created_at_idx" ON "messaging"."handoffs"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "handoffs_one_open_per_conversation_key" ON "messaging"."handoffs"("conversation_id") WHERE (state = ANY (ARRAY['PENDING'::core.handoff_state, 'ACCEPTED'::core.handoff_state]));

-- CreateIndex
CREATE INDEX "delivery_events_message_id_occurred_at_idx" ON "messaging"."delivery_events"("message_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_events_organization_id_provider_external_event_id_key" ON "messaging"."delivery_events"("organization_id", "provider", "external_event_id");

-- CreateIndex
CREATE INDEX "ai_runs_organization_id_kind_created_at_idx" ON "ai"."ai_runs"("organization_id", "kind", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ai_runs_conversation_id_created_at_idx" ON "ai"."ai_runs"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_documents_organization_id_kind_idx" ON "ai"."knowledge_documents"("organization_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_organization_id_document_key_version_key" ON "ai"."knowledge_documents"("organization_id", "document_key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "training_scenarios_organization_id_name_key" ON "ai"."training_scenarios"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "template_catalog_organization_id_slug_key" ON "studio"."template_catalog"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "client_sites_organization_id_opportunity_id_key" ON "studio"."client_sites"("organization_id", "opportunity_id");

-- AddForeignKey
ALTER TABLE "core"."sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."sessions" ADD CONSTRAINT "sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."memberships" ADD CONSTRAINT "memberships_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."audit_log" ADD CONSTRAINT "audit_log_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."audit_log" ADD CONSTRAINT "audit_log_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."domain_events" ADD CONSTRAINT "domain_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."app_settings" ADD CONSTRAINT "app_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_permissions" ADD CONSTRAINT "contact_permissions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_permissions" ADD CONSTRAINT "contact_permissions_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "prospecting"."leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_permissions" ADD CONSTRAINT "contact_permissions_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_suppressions" ADD CONSTRAINT "contact_suppressions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_suppressions" ADD CONSTRAINT "contact_suppressions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "prospecting"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_suppressions" ADD CONSTRAINT "contact_suppressions_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "prospecting"."leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_suppressions" ADD CONSTRAINT "contact_suppressions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."contact_suppressions" ADD CONSTRAINT "contact_suppressions_revoked_by_user_id_fkey" FOREIGN KEY ("revoked_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."search_runs" ADD CONSTRAINT "search_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."search_runs" ADD CONSTRAINT "search_runs_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."search_run_results" ADD CONSTRAINT "search_run_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."search_run_results" ADD CONSTRAINT "search_run_results_organization_id_search_run_id_fkey" FOREIGN KEY ("organization_id", "search_run_id") REFERENCES "prospecting"."search_runs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."search_run_results" ADD CONSTRAINT "search_run_results_organization_id_company_id_fkey" FOREIGN KEY ("organization_id", "company_id") REFERENCES "prospecting"."companies"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."companies" ADD CONSTRAINT "companies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."company_match_reviews" ADD CONSTRAINT "company_match_reviews_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."company_match_reviews" ADD CONSTRAINT "company_match_reviews_search_run_id_fkey" FOREIGN KEY ("search_run_id") REFERENCES "prospecting"."search_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."company_match_reviews" ADD CONSTRAINT "company_match_reviews_candidate_company_id_fkey" FOREIGN KEY ("candidate_company_id") REFERENCES "prospecting"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."company_match_reviews" ADD CONSTRAINT "company_match_reviews_suspected_company_id_fkey" FOREIGN KEY ("suspected_company_id") REFERENCES "prospecting"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."company_match_reviews" ADD CONSTRAINT "company_match_reviews_decided_by_user_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."lead_sources" ADD CONSTRAINT "lead_sources_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."lead_sources" ADD CONSTRAINT "lead_sources_organization_id_company_id_fkey" FOREIGN KEY ("organization_id", "company_id") REFERENCES "prospecting"."companies"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."lead_sources" ADD CONSTRAINT "lead_sources_search_run_id_fkey" FOREIGN KEY ("search_run_id") REFERENCES "prospecting"."search_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."leads" ADD CONSTRAINT "leads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."leads" ADD CONSTRAINT "leads_organization_id_company_id_fkey" FOREIGN KEY ("organization_id", "company_id") REFERENCES "prospecting"."companies"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."leads" ADD CONSTRAINT "leads_imported_from_run_id_fkey" FOREIGN KEY ("imported_from_run_id") REFERENCES "prospecting"."search_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospecting"."leads" ADD CONSTRAINT "leads_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."opportunities" ADD CONSTRAINT "opportunities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."opportunities" ADD CONSTRAINT "opportunities_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "prospecting"."leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."opportunities" ADD CONSTRAINT "opportunities_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."stage_history" ADD CONSTRAINT "stage_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."stage_history" ADD CONSTRAINT "stage_history_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "prospecting"."leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."stage_history" ADD CONSTRAINT "stage_history_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "crm"."opportunities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."stage_history" ADD CONSTRAINT "stage_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."activities" ADD CONSTRAINT "activities_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."activities" ADD CONSTRAINT "activities_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "crm"."opportunities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."activities" ADD CONSTRAINT "activities_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."notes" ADD CONSTRAINT "notes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."notes" ADD CONSTRAINT "notes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "prospecting"."leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."notes" ADD CONSTRAINT "notes_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "crm"."opportunities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."notes" ADD CONSTRAINT "notes_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."lead_scores" ADD CONSTRAINT "lead_scores_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."lead_scores" ADD CONSTRAINT "lead_scores_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "prospecting"."leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."lead_qualifications" ADD CONSTRAINT "lead_qualifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."lead_qualifications" ADD CONSTRAINT "lead_qualifications_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "prospecting"."leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."lead_qualifications" ADD CONSTRAINT "lead_qualifications_qualified_by_user_id_fkey" FOREIGN KEY ("qualified_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."proposals" ADD CONSTRAINT "proposals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."proposals" ADD CONSTRAINT "proposals_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "crm"."opportunities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."proposals" ADD CONSTRAINT "proposals_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaigns" ADD CONSTRAINT "campaigns_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaigns" ADD CONSTRAINT "campaigns_playbook_document_id_fkey" FOREIGN KEY ("playbook_document_id") REFERENCES "ai"."knowledge_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaigns" ADD CONSTRAINT "campaigns_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaigns" ADD CONSTRAINT "campaigns_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaign_leads" ADD CONSTRAINT "campaign_leads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaign_leads" ADD CONSTRAINT "campaign_leads_organization_id_campaign_id_fkey" FOREIGN KEY ("organization_id", "campaign_id") REFERENCES "crm"."campaigns"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaign_leads" ADD CONSTRAINT "campaign_leads_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "prospecting"."leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."campaign_leads" ADD CONSTRAINT "campaign_leads_ai_run_id_fkey" FOREIGN KEY ("ai_run_id") REFERENCES "ai"."ai_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."conversations" ADD CONSTRAINT "conversations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."conversations" ADD CONSTRAINT "conversations_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "prospecting"."leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."conversations" ADD CONSTRAINT "conversations_assignee_user_id_fkey" FOREIGN KEY ("assignee_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."conversation_members" ADD CONSTRAINT "conversation_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."conversation_members" ADD CONSTRAINT "conversation_members_organization_id_conversation_id_fkey" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "messaging"."conversations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."conversation_members" ADD CONSTRAINT "conversation_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."messages" ADD CONSTRAINT "messages_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."messages" ADD CONSTRAINT "messages_organization_id_conversation_id_fkey" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "messaging"."conversations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."messages" ADD CONSTRAINT "messages_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."messages" ADD CONSTRAINT "messages_ai_run_id_fkey" FOREIGN KEY ("ai_run_id") REFERENCES "ai"."ai_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."notifications" ADD CONSTRAINT "notifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."handoffs" ADD CONSTRAINT "handoffs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."handoffs" ADD CONSTRAINT "handoffs_organization_id_conversation_id_fkey" FOREIGN KEY ("organization_id", "conversation_id") REFERENCES "messaging"."conversations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."handoffs" ADD CONSTRAINT "handoffs_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "prospecting"."leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."handoffs" ADD CONSTRAINT "handoffs_triggered_by_user_id_fkey" FOREIGN KEY ("triggered_by_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."handoffs" ADD CONSTRAINT "handoffs_assignee_user_id_fkey" FOREIGN KEY ("assignee_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."delivery_events" ADD CONSTRAINT "delivery_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messaging"."delivery_events" ADD CONSTRAINT "delivery_events_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "messaging"."messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."ai_runs" ADD CONSTRAINT "ai_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."ai_runs" ADD CONSTRAINT "ai_runs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "messaging"."conversations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."knowledge_documents" ADD CONSTRAINT "knowledge_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."knowledge_documents" ADD CONSTRAINT "knowledge_documents_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "core"."users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai"."training_scenarios" ADD CONSTRAINT "training_scenarios_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio"."template_catalog" ADD CONSTRAINT "template_catalog_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio"."client_sites" ADD CONSTRAINT "client_sites_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "core"."organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio"."client_sites" ADD CONSTRAINT "client_sites_organization_id_opportunity_id_fkey" FOREIGN KEY ("organization_id", "opportunity_id") REFERENCES "crm"."opportunities"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio"."client_sites" ADD CONSTRAINT "client_sites_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "studio"."template_catalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- SQL manual (Prisma não modela CHECK nem trigger; ambos ficam fora do diff do migrate).
-- ===========================================================================

-- CHECKs ---------------------------------------------------------------------

-- E-mail sempre minúsculo: o único simples em users.email vale como único por lower(email).
ALTER TABLE "core"."users" ADD CONSTRAINT "users_email_lowercase_check" CHECK (email = lower(email));

ALTER TABLE "core"."contact_suppressions"
  ADD CONSTRAINT "contact_suppressions_target_check"
    CHECK ((channel IS NOT NULL AND normalized_contact IS NOT NULL) OR (normalized_contact IS NULL AND company_id IS NOT NULL)),
  ADD CONSTRAINT "contact_suppressions_revocation_check"
    CHECK ((revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL)
        OR (revoked_at IS NOT NULL AND revoke_reason IS NOT NULL));

ALTER TABLE "prospecting"."search_runs"
  ADD CONSTRAINT "search_runs_request_check" CHECK (radius_m BETWEEN 500 AND 50000 AND max_calls BETWEEN 1 AND 21),
  ADD CONSTRAINT "search_runs_calls_check" CHECK (calls_planned >= 1 AND calls_planned <= max_calls AND calls_made >= 0),
  ADD CONSTRAINT "search_runs_confirmed_check" CHECK (status IS NULL OR confirmed_at IS NOT NULL);

ALTER TABLE "prospecting"."search_run_results"
  ADD CONSTRAINT "search_run_results_new_check" CHECK (NOT (is_new AND exclusion_reason IS NOT NULL));

ALTER TABLE "prospecting"."companies"
  ADD CONSTRAINT "companies_cnpj_check" CHECK (cnpj IS NULL OR cnpj ~ '^[0-9]{14}$'),
  ADD CONSTRAINT "companies_phone_e164_check" CHECK (normalized_phone IS NULL OR normalized_phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "companies_domain_check" CHECK (normalized_domain IS NULL OR normalized_domain = lower(normalized_domain)),
  ADD CONSTRAINT "companies_score_check" CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  ADD CONSTRAINT "companies_rating_check" CHECK (rating IS NULL OR rating BETWEEN 0 AND 5),
  ADD CONSTRAINT "companies_google_expiry_check" CHECK ((fetched_at IS NULL) = (expires_at IS NULL)),
  ADD CONSTRAINT "companies_details_expiry_check" CHECK ((details_fetched_at IS NULL) = (details_expires_at IS NULL));

ALTER TABLE "prospecting"."company_match_reviews"
  ADD CONSTRAINT "company_match_reviews_decision_check" CHECK ((status = 'PENDING') = (decided_at IS NULL));

ALTER TABLE "prospecting"."leads"
  ADD CONSTRAINT "leads_lost_reason_check" CHECK (status <> 'LOST' OR lost_reason IS NOT NULL);

ALTER TABLE "crm"."opportunities"
  ADD CONSTRAINT "opportunities_value_check" CHECK (expected_value IS NULL OR expected_value >= 0),
  ADD CONSTRAINT "opportunities_currency_check" CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$');

ALTER TABLE "crm"."notes"
  ADD CONSTRAINT "notes_target_check" CHECK (lead_id IS NOT NULL OR opportunity_id IS NOT NULL);

ALTER TABLE "crm"."lead_scores"
  ADD CONSTRAINT "lead_scores_score_check" CHECK (score BETWEEN 0 AND 100);

ALTER TABLE "crm"."proposals"
  ADD CONSTRAINT "proposals_amount_check" CHECK (amount >= 0),
  ADD CONSTRAINT "proposals_currency_check" CHECK (currency ~ '^[A-Z]{3}$');

-- Campanha só passa de DRAFT (exceto CANCELLED) com aprovação registrada (FR-CAMP-002).
ALTER TABLE "crm"."campaigns"
  ADD CONSTRAINT "campaigns_approval_check"
    CHECK (status IN ('DRAFT', 'CANCELLED') OR (approved_at IS NOT NULL AND approved_by_user_id IS NOT NULL)),
  ADD CONSTRAINT "campaigns_window_check"
    CHECK ((window_start_minute IS NULL OR window_start_minute BETWEEN 0 AND 1439)
       AND (window_end_minute IS NULL OR window_end_minute BETWEEN 0 AND 1439)
       AND (rate_limit_per_hour IS NULL OR rate_limit_per_hour > 0));

ALTER TABLE "messaging"."handoffs"
  ADD CONSTRAINT "handoffs_trigger_check" CHECK (triggered_by_kind <> 'USER' OR triggered_by_user_id IS NOT NULL);

ALTER TABLE "ai"."knowledge_documents"
  ADD CONSTRAINT "knowledge_documents_version_check" CHECK (version >= 1);

-- Triggers -------------------------------------------------------------------

-- Tabelas append-only: nenhuma linha é alterada nem apagada.
CREATE FUNCTION "core"."forbid_mutation"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '%.% é append-only: % não permitido', TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$;

CREATE TRIGGER "audit_log_append_only" BEFORE UPDATE OR DELETE ON "core"."audit_log"
  FOR EACH ROW EXECUTE FUNCTION "core"."forbid_mutation"();
CREATE TRIGGER "stage_history_append_only" BEFORE UPDATE OR DELETE ON "crm"."stage_history"
  FOR EACH ROW EXECUTE FUNCTION "core"."forbid_mutation"();
CREATE TRIGGER "lead_scores_append_only" BEFORE UPDATE OR DELETE ON "crm"."lead_scores"
  FOR EACH ROW EXECUTE FUNCTION "core"."forbid_mutation"();
-- Revogar permissão = inserir novo registro REVOKED (SDD §6.3).
CREATE TRIGGER "contact_permissions_append_only" BEFORE UPDATE OR DELETE ON "core"."contact_permissions"
  FOR EACH ROW EXECUTE FUNCTION "core"."forbid_mutation"();

-- Opt-out permanente (FR-COMP-002): sem DELETE nem TRUNCATE; UPDATE só revoga uma vez.
CREATE TRIGGER "contact_suppressions_no_delete" BEFORE DELETE ON "core"."contact_suppressions"
  FOR EACH ROW EXECUTE FUNCTION "core"."forbid_mutation"();
CREATE TRIGGER "contact_suppressions_no_truncate" BEFORE TRUNCATE ON "core"."contact_suppressions"
  FOR EACH STATEMENT EXECUTE FUNCTION "core"."forbid_mutation"();

CREATE FUNCTION "core"."contact_suppressions_guard_update"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'core.contact_suppressions: supressão % já revogada é imutável', OLD.id USING ERRCODE = 'P0001';
  END IF;
  IF NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'core.contact_suppressions: UPDATE só é permitido para revogar (revoked_at)' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW.id, NEW.organization_id, NEW.channel, NEW.normalized_contact, NEW.company_id, NEW.lead_id,
      NEW.source, NEW.reason, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.channel, OLD.normalized_contact, OLD.company_id, OLD.lead_id,
      OLD.source, OLD.reason, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'core.contact_suppressions: só revoked_at, revoked_by_user_id e revoke_reason podem mudar' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "contact_suppressions_guard_update" BEFORE UPDATE ON "core"."contact_suppressions"
  FOR EACH ROW EXECUTE FUNCTION "core"."contact_suppressions_guard_update"();
