import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { MembershipRole } from '@fareja/database';
import type { Request } from 'express';

import { AppError } from '../../common/errors';
import { requestContext } from '../../common/logger';
import { ALLOW_NO_ORG, type AuthContext, IS_PUBLIC, MIN_ROLE, ROLE_RANK } from './auth.decorators';
import { AuthService, SESSION_COOKIE } from './auth.service';

/**
 * Guard global (default-deny): sessão (FR-AUTH-001) + organização ativa + papel mínimo (FR-ACCESS-001).
 * O escopo por organização dos dados é aplicado nos services (FR-ACCESS-002).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    const auth = token ? await this.auth.resolve(token) : null;
    if (!auth) throw new AppError(401, 'UNAUTHENTICATED', 'Sessão ausente ou expirada.');
    req.auth = auth;
    const store = requestContext.getStore();
    if (store) Object.assign(store, { userId: auth.userId, organizationId: auth.organizationId ?? undefined });

    if (this.reflector.getAllAndOverride<boolean>(ALLOW_NO_ORG, targets)) return true;
    if (!auth.organizationId || !auth.role) {
      throw new AppError(403, 'ORGANIZATION_REQUIRED', 'Crie ou selecione uma organização.');
    }
    const required =
      this.reflector.getAllAndOverride<MembershipRole>(MIN_ROLE, targets) ??
      (req.method === 'GET' || req.method === 'HEAD' ? 'viewer' : 'sales');
    if (ROLE_RANK[auth.role] < ROLE_RANK[required])
      throw new AppError(403, 'FORBIDDEN', 'Papel sem permissão para esta ação.');
    return true;
  }
}
