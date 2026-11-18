import { createHash, createHmac, randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import type Redis from 'ioredis';

import { AppError } from '../../common/errors';
import { logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { PRISMA, REDIS, type Db } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import type { AuthContext } from './auth.decorators';

export const SESSION_COOKIE = 'fareja_session';

// OWASP (2025): argon2id m=19 MiB, t=2, p=1.
const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (password: string) => hash(password, ARGON);

const LOGIN_WINDOW_S = 15 * 60;
const MAX_PER_IP = 20;
const MAX_PER_IP_EMAIL = 5;
const LAST_SEEN_EVERY_MS = 5 * 60_000;

const sha = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 32);

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  /** O banco guarda só HMAC-SHA256(SESSION_SECRET, token): vazamento do banco não revela sessões. */
  tokenHash(token: string) {
    return createHmac('sha256', this.config.SESSION_SECRET).update(token).digest('hex');
  }

  get sessionTtlMs() {
    return this.config.SESSION_TTL_HOURS * 3_600_000;
  }

  async login(emailRaw: string, password: string, ip: string) {
    const email = emailRaw.trim().toLowerCase();
    await this.enforceRateLimit(ip, email);

    const user = await this.db.user.findUnique({ where: { email } });
    // Sempre roda o verify (hash fictício se não houver usuário/senha): tempo não revela e-mail cadastrado.
    this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
    const stored = user?.passwordHash ?? (await this.dummyHash);
    const valid = await verify(stored, password).catch(() => false);
    if (!user || !user.passwordHash || !valid || user.deactivatedAt) {
      await this.recordFailure(ip, email);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha inválidos.');
    }
    await this.redis.del(this.ipEmailKey(ip, email)).catch(() => undefined);
    return this.openSession(user.id, 'auth.login');
  }

  /**
   * Login sem senha só para desenvolvimento local (uso de um único dono): entra como DEV_OWNER_EMAIL.
   * Fora de NODE_ENV=development, ou sem DEV_OWNER_EMAIL, não existe (404).
   */
  async devLogin() {
    const { NODE_ENV, DEV_OWNER_EMAIL } = this.config;
    if (NODE_ENV !== 'development' || !DEV_OWNER_EMAIL) throw new AppError(404, 'NOT_FOUND', 'Recurso não encontrado.');
    const user = await this.db.user.findUnique({ where: { email: DEV_OWNER_EMAIL.toLowerCase() } });
    if (!user || user.deactivatedAt) throw new AppError(404, 'NOT_FOUND', 'Dono de desenvolvimento não encontrado.');
    return this.openSession(user.id, 'auth.dev_login');
  }

  private async openSession(userId: string, action: 'auth.login' | 'auth.dev_login') {
    const user = { id: userId };
    // MVP: uma organização ativa por sessão — a mais antiga do usuário (SDD §2.4).
    const membership = await this.db.membership.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'asc' },
    });
    const token = randomBytes(32).toString('base64url');
    const session = await this.db.$transaction(async (tx) => {
      const s = await tx.session.create({
        data: {
          tokenHash: this.tokenHash(token),
          userId: user.id,
          organizationId: membership?.organizationId ?? null,
          expiresAt: new Date(Date.now() + this.sessionTtlMs),
          lastSeenAt: new Date(),
        },
      });
      await this.audit.record(tx, {
        organizationId: s.organizationId,
        actorUserId: user.id,
        action,
        targetType: 'session',
        targetId: s.id,
      });
      return s;
    });
    return { token, session };
  }

  async resolve(token: string): Promise<AuthContext | null> {
    const session = await this.db.session.findUnique({
      where: { tokenHash: this.tokenHash(token) },
      include: { user: { select: { deactivatedAt: true } } },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || session.user.deactivatedAt) return null;
    if (!session.lastSeenAt || Date.now() - session.lastSeenAt.getTime() > LAST_SEEN_EVERY_MS) {
      void this.db.session
        .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
        .catch(() => undefined);
    }
    // Papel lido a cada requisição: mudança de papel vale na próxima (SDD §2.3).
    const membership = session.organizationId
      ? await this.db.membership.findUnique({
          where: { organizationId_userId: { organizationId: session.organizationId, userId: session.userId } },
        })
      : null;
    return {
      userId: session.userId,
      sessionId: session.id,
      organizationId: membership?.organizationId ?? null,
      role: membership?.role ?? null,
    };
  }

  async logout(auth: AuthContext) {
    await this.db.$transaction(async (tx) => {
      await tx.session.update({ where: { id: auth.sessionId }, data: { revokedAt: new Date() } });
      await this.audit.record(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'auth.logout',
        targetType: 'session',
        targetId: auth.sessionId,
      });
    });
  }

  async sessionInfo(auth: AuthContext) {
    const [user, session, org] = await Promise.all([
      this.db.user.findUniqueOrThrow({ where: { id: auth.userId } }),
      this.db.session.findUniqueOrThrow({ where: { id: auth.sessionId } }),
      auth.organizationId ? this.db.organization.findUnique({ where: { id: auth.organizationId } }) : null,
    ]);
    return {
      user: {
        id: user.id,
        email: user.email,
        display_name: user.displayName,
        message_signature: user.messageSignature,
      },
      organization: org
        ? { id: org.id, name: org.name, commercial_name: org.commercialName, timezone: org.timezone }
        : null,
      role: auth.role,
      expires_at: session.expiresAt.toISOString(),
    };
  }

  private ipKey = (ip: string) => `rl:login:ip:${sha(ip)}`;
  private ipEmailKey = (ip: string, email: string) => `rl:login:ipe:${sha(`${ip}|${email}`)}`;

  /**
   * Limite de falhas de login por IP e por IP+e-mail (janela de 15 min); só falhas contam, então logins
   * válidos atrás de um mesmo NAT não se bloqueiam. Redis fora: registra e segue (fail-open).
   */
  private async enforceRateLimit(ip: string, email: string) {
    let counts: (string | null)[];
    try {
      counts = await this.redis.mget(this.ipKey(ip), this.ipEmailKey(ip, email));
    } catch (err) {
      logger.event('warn', 'login_rate_limit_unavailable', { error: (err as Error).message });
      return;
    }
    if (Number(counts[0] ?? 0) >= MAX_PER_IP || Number(counts[1] ?? 0) >= MAX_PER_IP_EMAIL) {
      throw new AppError(429, 'RATE_LIMITED', 'Muitas tentativas de login. Tente mais tarde.', undefined, {
        'Retry-After': String(LOGIN_WINDOW_S),
      });
    }
  }

  private async recordFailure(ip: string, email: string) {
    const keys = [this.ipKey(ip), this.ipEmailKey(ip, email)] as const;
    await this.redis
      .multi()
      .incr(keys[0])
      .expire(keys[0], LOGIN_WINDOW_S, 'NX')
      .incr(keys[1])
      .expire(keys[1], LOGIN_WINDOW_S, 'NX')
      .exec()
      .catch(() => undefined);
  }
}
