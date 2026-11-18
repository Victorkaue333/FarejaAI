// Os logs de um fluxo completo (conexão, recebimento, envio, recusa) não contêm telefone,
// corpo de mensagem, tokens, assinatura nem QR.
import { describe, expect, it } from 'vitest';
import { createGateway } from '../src/gateway.js';
import { maskPhone } from '../src/logger.js';
import type { SimulatedProvider } from '../src/providers/simulated.js';
import { MemoryReplayGuard } from '../src/send/authorization.js';
import { captureLogger, FakeTransport, flush, inbound, PHONE, SECRET, signedCommand, testConfig, tmp, TOKEN } from './helpers.js';

describe('logs sem PII nem segredos', () => {
  it('fluxo completo', async () => {
    const cap = captureLogger();
    let allow = true;
    const gw = await createGateway(testConfig(await tmp()), cap.logger, {
      transport: new FakeTransport(),
      replay: new MemoryReplayGuard(),
      policy: { verify: async () => (allow ? { decision: 'ALLOWED' } : { decision: 'BLOCKED', reason: 'OPT_OUT' }) },
    });
    await gw.start();
    const provider = gw.provider as SimulatedProvider;
    provider.simulateIncoming([inbound('IN1', 'meu cpf é 123.456.789-00, me liga')]);
    await flush();
    const ok = signedCommand({ text: 'Proposta confidencial: R$ 4.990' });
    expect((await gw.sender.send(ok)).ok).toBe(true);
    expect((await gw.sender.send(ok)).ok).toBe(false); // replay
    allow = false;
    expect((await gw.sender.send(signedCommand({ text: 'texto bloqueado' }))).ok).toBe(false);
    cap.logger.info({ text: 'vazamento acidental', recipient: PHONE, qr: 'QRDATA' }, 'campos sensíveis são censurados');
    await gw.stop();

    const out = cap.text();
    expect(out.length).toBeGreaterThan(0);
    expect(out).toContain('message received');
    expect(out).toContain('send refused by backend policy');
    for (const forbidden of [
      PHONE,
      PHONE.slice(2), // sem DDI
      '123.456.789-00',
      'Proposta confidencial',
      'texto bloqueado',
      'vazamento acidental',
      'QRDATA',
      SECRET,
      TOKEN,
      ok.authorization.signature,
    ]) {
      expect(out, `log contains ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('maskPhone mantém só os 4 últimos dígitos', () => {
    expect(maskPhone('5511987654321')).toBe('***4321');
    expect(maskPhone(null)).toBe('unknown');
  });
});
