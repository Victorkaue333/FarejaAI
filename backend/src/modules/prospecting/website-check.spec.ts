import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertSafeUrl, checkWebsite, isPublicAddress, safeLookup } from './website-check';

describe('guarda SSRF: endereços', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    'não-é-ip',
  ])('bloqueia %s', (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('aceita %s', (ip) =>
    expect(isPublicAddress(ip)).toBe(true),
  );
});

describe('guarda SSRF: URL', () => {
  it.each([
    'file:///etc/passwd',
    'ftp://exemplo.test/',
    'gopher://exemplo.test/',
    'http://user:senha@exemplo.test/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://169.254.169.254/latest/meta-data',
    'http://localhost:3001/',
    'http://api.localhost/',
    'http://servico.internal/',
    'não é url',
  ])('recusa %s', (url) => expect(() => assertSafeUrl(url)).toThrow());
  it('aceita http/https público', () => expect(assertSafeUrl('https://8.8.8.8/').hostname).toBe('8.8.8.8'));
});

describe('checkWebsite', () => {
  let server: Server;
  let base: string;
  const local = (a: string) => a === '127.0.0.1';
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/ok') return void res.writeHead(200).end('ok');
      if (req.url === '/to-ok') return void res.writeHead(302, { location: '/ok' }).end();
      if (req.url === '/to-metadata') return void res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      if (req.url === '/to-localhost') return void res.writeHead(301, { location: 'http://localhost/' }).end();
      if (req.url === '/loop') return void res.writeHead(302, { location: '/loop' }).end();
      if (req.url === '/slow') return void setTimeout(() => res.writeHead(200).end(), 2_000);
      res.writeHead(500).end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('com a política padrão, servidor em loopback é bloqueado (nenhuma conexão)', async () => {
    expect(await checkWebsite(`${base}/ok`)).toBe(false);
  });
  it('responde 200 e segue redirecionamento revalidado', async () => {
    expect(await checkWebsite(`${base}/ok`, { isAllowed: local })).toBe(true);
    expect(await checkWebsite(`${base}/to-ok`, { isAllowed: local })).toBe(true);
  });
  it('redirecionamento para metadata/localhost é bloqueado', async () => {
    expect(await checkWebsite(`${base}/to-metadata`, { isAllowed: local })).toBe(false);
    expect(await checkWebsite(`${base}/to-localhost`, { isAllowed: local })).toBe(false);
  });
  it('limite de redirecionamentos, 5xx e timeout curto → false', async () => {
    expect(await checkWebsite(`${base}/loop`, { isAllowed: local })).toBe(false);
    expect(await checkWebsite(`${base}/erro`, { isAllowed: local })).toBe(false);
    const t = Date.now();
    expect(await checkWebsite(`${base}/slow`, { isAllowed: local, timeoutMs: 200 })).toBe(false);
    expect(Date.now() - t).toBeLessThan(1_500);
  });
  it('nome que resolve para IP privado é recusado no lookup do próprio socket (sem DNS rebinding)', async () => {
    const resolve = (allow: (a: string) => boolean) =>
      new Promise<string>((ok, fail) =>
        safeLookup(allow)('localhost', {}, (err, address) => (err ? fail(err) : ok(String(address)))),
      );
    await expect(resolve(isPublicAddress)).rejects.toThrow('endereço não público');
    await expect(resolve(() => true)).resolves.toMatch(/^(127\.0\.0\.1|::1)$/);
    expect(() => assertSafeUrl('http://localhost./')).toThrow();
  });
});
