import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * Verificação HTTP própria do site (FR-PROS-005) com proteção contra SSRF:
 * - só http/https, sem credenciais na URL;
 * - todo endereço resolvido precisa ser público (bloqueia privados, loopback, link-local, CGNAT,
 *   multicast, reservados, IPv6 local e IPv4 mapeado), validado no `lookup` do próprio socket — a conexão
 *   vai para o IP conferido (sem janela de DNS rebinding);
 * - redirecionamentos manuais (no máximo 3), cada salto revalidado; timeout curto; corpo descartado.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  blocked.addSubnet(net, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6) {
    // IPv4 mapeado (::ffff:10.0.0.1) é avaliado como IPv4.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped?.[1]) return isPublicAddress(mapped[1]);
    return !blocked.check(address, 'ipv6');
  }
  return !blocked.check(address, 'ipv4');
}

export class UnsafeUrlError extends Error {}

export interface WebsiteCheckOptions {
  timeoutMs?: number;
  maxRedirects?: number;
  /** Política de endereço (padrão: só públicos). Testes trocam para aceitar o servidor local. */
  isAllowed?: (address: string) => boolean;
}

export function safeLookup(isAllowed: (a: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
      if (err) return callback(err, '', 0);
      const bad = addresses.find((a) => !isAllowed(a.address));
      const first = addresses[0];
      if (bad || !first) return callback(new UnsafeUrlError('endereço não público'), '', 0);
      if ((options as { all?: boolean }).all)
        return (callback as (e: null, a: LookupAddress[]) => void)(null, addresses);
      callback(null, first.address, first.family);
    });
  };
}

export function assertSafeUrl(raw: string, isAllowed: (a: string) => boolean = isPublicAddress): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError('URL inválida');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('protocolo não permitido');
  if (url.username || url.password) throw new UnsafeUrlError('credenciais na URL');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host) && !isAllowed(host)) throw new UnsafeUrlError('endereço não público');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new UnsafeUrlError('host interno');
  return url;
}

function requestOnce(
  url: URL,
  lookup: LookupFunction,
  timeoutMs: number,
): Promise<{ status: number; location?: string }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      { method: 'GET', lookup, timeout: timeoutMs, headers: { 'user-agent': 'FarejaAI-SiteCheck/1.0', accept: '*/*' } },
      (res) => {
        res.destroy();
        resolve({ status: res.statusCode ?? 0, location: res.headers.location });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/** true = respondeu 2xx/3xx final; false = fora do ar, bloqueado pela política ou erro. Nunca lança. */
export async function checkWebsite(raw: string, opts: WebsiteCheckOptions = {}): Promise<boolean> {
  const isAllowed = opts.isAllowed ?? isPublicAddress;
  const lookup = safeLookup(isAllowed);
  const deadline = Date.now() + (opts.timeoutMs ?? 5_000);
  try {
    let url = assertSafeUrl(raw, isAllowed);
    for (let hop = 0; hop <= (opts.maxRedirects ?? 3); hop++) {
      const left = deadline - Date.now();
      if (left <= 0) return false;
      const res = await requestOnce(url, lookup, left);
      if (res.status >= 300 && res.status < 400 && res.location) {
        url = assertSafeUrl(new URL(res.location, url).toString(), isAllowed);
        continue;
      }
      return res.status >= 200 && res.status < 400;
    }
    return false;
  } catch {
    return false;
  }
}
