import { Body, Controller, Get, HttpCode, Inject, Injectable, Patch, Post, Req, Res } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';

import { zp } from '../../common/http';
import { logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { PRISMA, type Db } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import { ensureDefaultTemplates } from '../studio/default-templates';
import { AllowNoOrg, type AuthContext, CurrentAuth, Public } from './auth.decorators';
import { AuthService, hashPassword, SESSION_COOKIE } from './auth.service';

const LoginBody = z.object({ email: z.email().max(320), password: z.string().min(8).max(200) });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private cookieOptions(): CookieOptions {
    return { httpOnly: true, sameSite: 'lax', secure: this.config.cookieSecure, path: '/' };
  }

  @Public()
  @Post('login')
  @HttpCode(204)
  async login(
    @Body(zp(LoginBody)) body: z.infer<typeof LoginBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { token } = await this.auth.login(body.email, body.password, req.ip ?? 'unknown');
    res.cookie(SESSION_COOKIE, token, { ...this.cookieOptions(), maxAge: this.auth.sessionTtlMs });
  }

  /** Só NODE_ENV=development (404 fora disso): entra como o dono fictício, sem senha. */
  @Public()
  @Post('dev-login')
  @HttpCode(204)
  async devLogin(@Res({ passthrough: true }) res: Response) {
    const { token } = await this.auth.devLogin();
    res.cookie(SESSION_COOKIE, token, { ...this.cookieOptions(), maxAge: this.auth.sessionTtlMs });
  }

  @AllowNoOrg()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentAuth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(auth);
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  @AllowNoOrg()
  @Get('session')
  session(@CurrentAuth() auth: AuthContext) {
    return this.auth.sessionInfo(auth);
  }
}

/**
 * Bootstrap de desenvolvimento: com NODE_ENV=development e DEV_OWNER_EMAIL/DEV_OWNER_PASSWORD,
 * garante um usuário owner de uma organização fictícia. Nunca roda em production/test.
 */
@Injectable()
export class DevBootstrap {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async run() {
    const { NODE_ENV, DEV_OWNER_EMAIL, DEV_OWNER_PASSWORD, DEV_OWNER_NAME, DEV_ORGANIZATION_NAME } = this.config;
    if (NODE_ENV !== 'development' || !DEV_OWNER_EMAIL || !DEV_OWNER_PASSWORD) return;
    const email = DEV_OWNER_EMAIL.toLowerCase();
    const passwordHash = await hashPassword(DEV_OWNER_PASSWORD);
    await this.db.$transaction(async (tx) => {
      const user = await tx.user.upsert({
        where: { email },
        update: { passwordHash, ...(DEV_OWNER_NAME ? { displayName: DEV_OWNER_NAME } : {}) },
        create: { email, displayName: DEV_OWNER_NAME ?? 'Owner Dev (fictício)', passwordHash },
      });
      let membership = await tx.membership.findFirst({ where: { userId: user.id } });
      if (!membership) {
        const org = await tx.organization.create({
          data: { name: DEV_ORGANIZATION_NAME ?? 'Organização Dev (fictícia)' },
        });
        await tx.appSettings.create({ data: { organizationId: org.id } });
        membership = await tx.membership.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } });
      }
      if (DEV_ORGANIZATION_NAME)
        await tx.organization.update({
          where: { id: membership.organizationId },
          data: { name: DEV_ORGANIZATION_NAME },
        });
      await ensureDefaultTemplates(tx, membership.organizationId);
    });
    logger.event('info', 'dev_bootstrap_ready', { note: 'owner de desenvolvimento garantido' });
  }
}

const ProfileBody = z.strictObject({ display_name: z.string().trim().min(2).max(120) });

/** Perfil do próprio usuário (FR-USER-001): só a sessão altera o próprio nome; qualquer papel, inclusive viewer. */
@Controller('users')
export class UsersController {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  @AllowNoOrg()
  @Patch('me')
  async updateMe(@CurrentAuth() auth: AuthContext, @Body(zp(ProfileBody)) body: z.infer<typeof ProfileBody>) {
    return this.db.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id: auth.userId }, data: { displayName: body.display_name } });
      // Sem o nome no payload (PII): só o campo alterado.
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'user.profile_updated',
        targetType: 'user',
        targetId: auth.userId,
        payload: { fields: ['display_name'] },
      });
      return { id: user.id, email: user.email, display_name: user.displayName };
    });
  }
}
