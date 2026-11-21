import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';

import { CsrfMiddleware, RequestContextMiddleware } from './common/http';
import { ConfigModule } from './config/env';
import { InfraModule } from './infra/infra.module';
import { QueueModule } from './infra/queue/queue.module';
import { AgentConfigModule } from './modules/agent-config/agent-config.module';
import { AiClientModule, AiGatewayModule } from './modules/ai-gateway/ai.module';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { CrmModule } from './modules/crm/crm.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { FollowupsModule } from './modules/followups/followups.module';
import { HealthModule } from './modules/health/health.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { LeadImportModule } from './modules/lead-import/lead-import.module';
import { LeadsModule } from './modules/leads/leads.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { ProspectingModule } from './modules/prospecting/prospecting.module';
import { CommercialCatalogModule } from './modules/settings/commercial-catalog.module';
import { StudioModule } from './modules/studio/studio.module';

/**
 * Monólito modular (plano-fundacao §3.2). Módulo novo de negócio entra em `src/modules/<nome>/` e na
 * lista abaixo; o guard global já exige sessão, organização e papel (GET viewer, demais sales).
 */
@Module({
  imports: [
    ConfigModule,
    InfraModule,
    QueueModule,
    AuditModule,
    NotificationsModule,
    ComplianceModule,
    AiClientModule,
    HealthModule,
    AuthModule,
    OrganizationsModule,
    LeadsModule,
    LeadImportModule,
    ProspectingModule,
    CrmModule,
    DocumentsModule,
    ConversationsModule,
    CampaignsModule,
    FollowupsModule,
    AlertsModule,
    AiGatewayModule,
    KnowledgeModule,
    CommercialCatalogModule,
    AgentConfigModule,
    AnalyticsModule,
    StudioModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*path');
    // Rotas internas (gateway → backend) usam bearer próprio, não cookie: fora do CSRF.
    consumer.apply(CsrfMiddleware).exclude('internal/*path').forRoutes('*path');
  }
}
