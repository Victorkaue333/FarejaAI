// Prova estrutural do modo simulado: o módulo `baileys` nunca é carregado e nenhum socket é criado.
import { describe, expect, it, vi } from 'vitest';

const loads = vi.hoisted(() => ({ module: 0, sockets: 0 }));
vi.mock('baileys', () => {
  loads.module++;
  return {
    makeWASocket: () => {
      loads.sockets++;
      throw new Error('real socket must never be created in tests');
    },
  };
});

import { ConfigError, loadConfig } from '../src/config.js';
import { createGateway } from '../src/gateway.js';
import { MemoryReplayGuard } from '../src/send/authorization.js';
import { captureLogger, FakeTransport, ORG, signedCommand, testConfig, tmp } from './helpers.js';

const baseEnv = {
  WA_ORGANIZATION_ID: ORG,
  WA_SESSION_ID: 'sess-1',
  GATEWAY_INTERNAL_TOKEN: 't'.repeat(40),
  GATEWAY_SEND_SIGNING_SECRET: 's'.repeat(40),
  BACKEND_INTERNAL_URL: 'http://backend:3001',
  BACKEND_CALLBACK_TOKEN: 'b'.repeat(40),
  REDIS_URL: 'redis://redis:6379/0',
};

describe('modo simulado nunca instancia o Baileys', () => {
  it('padrão é simulated; gateway sobe, conecta, envia e nunca carrega o módulo baileys', async () => {
    const config = loadConfig(baseEnv);
    expect(config.mode).toBe('simulated');
    const gw = await createGateway(
      { ...config, dataDir: await tmp(), credentialsKey: null },
      captureLogger().logger,
      { transport: new FakeTransport(), replay: new MemoryReplayGuard(), policy: { verify: async () => ({ decision: 'ALLOWED' }) } },
    );
    await gw.start();
    expect(gw.provider.kind).toBe('simulated');
    expect(gw.session.getState()).toBe('open');
    const r = await gw.sender.send(signedCommand({ session_id: 'sess-1' }));
    expect(r.ok).toBe(true);
    await gw.stop();
    expect(loads.module).toBe(0);
    expect(loads.sockets).toBe(0);
  });

  it('segundo boot no modo simulado padrão (sem WA_CREDENTIALS_KEY, Redis fora) não quebra', async () => {
    const dir = await tmp();
    const config = { ...loadConfig(baseEnv), dataDir: dir, credentialsKey: null };
    for (let boot = 0; boot < 2; boot++) {
      const down = new FakeTransport();
      down.failing = true; // eventos de conexão ficam no outbox em disco
      const gw = await createGateway(config, captureLogger().logger, {
        transport: down,
        replay: new MemoryReplayGuard(),
        policy: { verify: async () => ({ decision: 'ALLOWED' }) },
      });
      await expect(gw.start()).resolves.toBeUndefined();
      expect(gw.session.getState()).toBe('open');
      await gw.stop();
    }
    expect(loads.module).toBe(0);
  });

  it('nenhum arquivo além de providers/baileys.ts importa o baileys em tempo de execução', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const offenders: string[] = [];
    const walk = async (dir: string) => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (p.endsWith('.ts')) {
          const src = await readFile(p, 'utf8');
          const runtimeImport = /^import\s+(?!type\b)[^;]*from\s+'baileys'/m.test(src);
          if (runtimeImport && !p.replace(/\\/g, '/').endsWith('src/providers/baileys.ts')) offenders.push(p);
        }
      }
    };
    await walk(join(import.meta.dirname, '..', 'src'));
    await walk(join(import.meta.dirname, '..', 'contracts'));
    expect(offenders).toEqual([]);
  });

  it('modo real exige a segunda trava e a chave de credenciais', () => {
    expect(() => loadConfig({ ...baseEnv, MESSAGING_MODE: 'baileys' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...baseEnv, MESSAGING_MODE: 'baileys', WA_REAL_SESSION_ENABLED: 'true' })).toThrow(
      /WA_CREDENTIALS_KEY/,
    );
    expect(() =>
      loadConfig({
        ...baseEnv,
        MESSAGING_MODE: 'baileys',
        WA_REAL_SESSION_ENABLED: 'true',
        WA_CREDENTIALS_KEY: Buffer.alloc(16).toString('base64'),
      }),
    ).toThrow(/32 bytes/);
    const ok = loadConfig({
      ...baseEnv,
      MESSAGING_MODE: 'baileys',
      WA_REAL_SESSION_ENABLED: 'true',
      WA_CREDENTIALS_KEY: Buffer.alloc(32, 3).toString('base64'),
    });
    expect(ok.mode).toBe('baileys'); // só valida a config; nenhuma conexão é aberta aqui
    expect(loads.sockets).toBe(0);
  });

  it('erros de config citam nomes de variáveis, nunca valores', () => {
    try {
      loadConfig({ ...baseEnv, GATEWAY_INTERNAL_TOKEN: 'curto-demais-SEGREDO' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain('GATEWAY_INTERNAL_TOKEN');
      expect((err as Error).message).not.toContain('SEGREDO');
    }
  });

  it('testConfig helper continua simulado', () => {
    expect(testConfig('x').mode).toBe('simulated');
  });
});
