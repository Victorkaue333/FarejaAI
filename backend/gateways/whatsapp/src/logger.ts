import { createHash } from 'node:crypto';
import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

// Defesa em profundidade: o código nunca loga texto, número ou segredo; se algum escapar, é censurado.
const REDACT = [
  'text',
  '*.text',
  'body',
  '*.body',
  'qr',
  '*.qr',
  'code',
  'pairing_code',
  'phone',
  '*.phone',
  'phone_e164',
  '*.phone_e164',
  'recipient',
  '*.recipient',
  'remote_jid',
  '*.remote_jid',
  'jid',
  'signature',
  '*.signature',
  'authorization',
  '*.authorization',
  'token',
  'creds',
  'key',
  'headers.authorization',
  'req.headers.authorization',
];

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    { level, base: { service: 'whatsapp-gateway' }, redact: { paths: REDACT, censor: '[REDACTED]' } },
    destination,
  );
}

/** Mantém só os 4 últimos dígitos: 5511999998888 → ***8888 */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return 'unknown';
  const digits = phone.replace(/\D/g, '');
  return digits.length <= 4 ? '***' : `***${digits.slice(-4)}`;
}

/** Referência estável e não reversível a um JID para correlacionar logs sem expor o número. */
export function jidRef(jid: string | null | undefined): string {
  if (!jid) return 'unknown';
  return `jid_${createHash('sha256').update(jid).digest('hex').slice(0, 12)}`;
}
