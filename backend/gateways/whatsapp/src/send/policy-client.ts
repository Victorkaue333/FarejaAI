import {
  VerifyAuthorizationResponse,
  type VerifyAuthorizationRequest,
} from '../../contracts/send.js';

export type PolicyDecision = VerifyAuthorizationResponse | { decision: 'UNAVAILABLE' };

/** Segunda verificação de política no backend, imediatamente antes do envio. */
export interface PolicyClient {
  verify(authorizationId: string, req: VerifyAuthorizationRequest, correlationId: string): Promise<PolicyDecision>;
}

/**
 * POST {BACKEND_INTERNAL_URL}/internal/v1/messaging/authorizations/{id}/verify
 * Qualquer coisa diferente de 200 com corpo válido (timeout, 5xx, JSON inválido) → UNAVAILABLE,
 * e o envio é recusado (fail closed).
 */
export class HttpPolicyClient implements PolicyClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async verify(authorizationId: string, req: VerifyAuthorizationRequest, correlationId: string) {
    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/internal/v1/messaging/authorizations/${encodeURIComponent(authorizationId)}/verify`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.token}`,
            'content-type': 'application/json',
            'x-correlation-id': correlationId,
          },
          body: JSON.stringify(req),
          signal: AbortSignal.timeout(this.timeoutMs),
          redirect: 'error',
        },
      );
      if (res.status !== 200) return { decision: 'UNAVAILABLE' } as const;
      const parsed = VerifyAuthorizationResponse.safeParse(await res.json());
      return parsed.success ? parsed.data : ({ decision: 'UNAVAILABLE' } as const);
    } catch {
      return { decision: 'UNAVAILABLE' } as const;
    }
  }
}
