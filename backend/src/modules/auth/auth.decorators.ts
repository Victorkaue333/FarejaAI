import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { MembershipRole } from '@fareja/database';
import type { Request } from 'express';

import { AppError } from '../../common/errors';

/** Sessão autenticada; organização/papel nulos antes do onboarding (FR-AUTH-002). */
export interface AuthContext {
  userId: string;
  sessionId: string;
  organizationId: string | null;
  role: MembershipRole | null;
}
/** Ator com organização ativa — o que toda rota de negócio recebe. */
export interface Actor extends AuthContext {
  organizationId: string;
  role: MembershipRole;
}

export const ROLE_RANK: Record<MembershipRole, number> = { viewer: 0, sales: 1, admin: 2, owner: 3 };

export const IS_PUBLIC = 'fareja:public';
export const MIN_ROLE = 'fareja:minRole';
export const ALLOW_NO_ORG = 'fareja:allowNoOrg';

/** Rota sem sessão (health, login). Todo o resto exige sessão por padrão. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/**
 * Papel mínimo (SDD §2.2). Sem o decorator: GET/HEAD exigem `viewer`; demais métodos exigem `sales`
 * — viewer nunca altera nada, mesmo em controller novo que esqueça o decorator.
 */
export const MinRole = (role: MembershipRole) => SetMetadata(MIN_ROLE, role);
/** Rota de sessão que funciona sem organização ativa (session, logout, criar organização). */
export const AllowNoOrg = () => SetMetadata(ALLOW_NO_ORG, true);

type AuthedRequest = Request & { auth?: AuthContext };

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth) throw new AppError(401, 'UNAUTHENTICATED', 'Sessão ausente ou expirada.');
  return auth;
});

export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth) throw new AppError(401, 'UNAUTHENTICATED', 'Sessão ausente ou expirada.');
  if (!auth.organizationId || !auth.role)
    throw new AppError(403, 'ORGANIZATION_REQUIRED', 'Crie ou selecione uma organização.');
  return auth as Actor;
});
