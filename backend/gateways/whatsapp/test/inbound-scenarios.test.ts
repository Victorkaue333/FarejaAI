import { describe, expect, it } from 'vitest';
import { MessageReceivedPayload } from '../contracts/events.js';
import { MessageNormalizer } from '../src/normalizer.js';
import type { RawMessage } from '../src/providers/types.js';
import { CONTACT_JID, PHONE } from './helpers.js';

// Cenários de entrada do WhatsApp real (Baileys) → payload normalizado. Ver docs/reports/fase-1.4/conversas-cenarios.md.
let seq = 0;
function raw(message: Record<string, unknown> | null, key: Record<string, unknown> = {}): RawMessage {
  return {
    key: { remoteJid: CONTACT_JID, id: `IN-${++seq}`, fromMe: false, ...key },
    message,
    messageTimestamp: 1_763_400_000,
    pushName: 'Cliente Teste',
  } as RawMessage;
}

function one(m: RawMessage) {
  const out = new MessageNormalizer().received('notify', [m]);
  expect(out.length).toBeLessThanOrEqual(1);
  if (out[0]) MessageReceivedPayload.parse(out[0].payload); // sempre dentro do contrato
  return out[0]?.payload ?? null;
}

describe('cenários de entrada: reação, edição, apagamento', () => {
  it('reação vira sinal sobre a mensagem original (emoji no texto)', () => {
    const p = one(raw({ reactionMessage: { key: { id: 'OUT-1', fromMe: true }, text: '👍' } }));
    expect(p).toMatchObject({ message_type: 'reaction', text: '👍', target_external_message_id: 'OUT-1' });
  });

  it('reação removida: texto vazio; reação sem alvo é descartada', () => {
    expect(one(raw({ reactionMessage: { key: { id: 'OUT-1' }, text: '' } }))).toMatchObject({
      message_type: 'reaction',
      text: '',
    });
    expect(one(raw({ reactionMessage: { text: '❤️' } }))).toBeNull();
  });

  it('edição (embrulhada em editedMessage) traz o texto novo e o alvo', () => {
    const p = one(
      raw({
        editedMessage: {
          message: {
            protocolMessage: { type: 14, key: { id: 'IN-ORIG' }, editedMessage: { conversation: 'me tira da lista' } },
          },
        },
      }),
    );
    expect(p).toMatchObject({ message_type: 'edit', text: 'me tira da lista', target_external_message_id: 'IN-ORIG' });
  });

  it('apagada pelo contato (REVOKE) vira sinal sem texto; outros protocolos são descartados', () => {
    expect(one(raw({ protocolMessage: { type: 0, key: { id: 'IN-ORIG' } } }))).toMatchObject({
      message_type: 'revoke',
      text: null,
      target_external_message_id: 'IN-ORIG',
    });
    expect(one(raw({ protocolMessage: { type: 3, ephemeralExpiration: 86400 } }))).toBeNull();
    expect(one(raw({ senderKeyDistributionMessage: { groupId: 'x' } }))).toBeNull();
  });
});

describe('cenários de entrada: mídia (só tipo e legenda, nada baixado)', () => {
  it.each([
    ['nota de voz', { audioMessage: { ptt: true, url: 'https://mmg.whatsapp.net/x', mediaKey: 'k' } }, 'audio', null],
    ['imagem com legenda', { imageMessage: { caption: 'quanto custa assim?', url: 'u' } }, 'image', 'quanto custa assim?'],
    ['vídeo', { videoMessage: { url: 'u' } }, 'video', null],
    ['documento', { documentMessage: { fileName: 'RG-joao.pdf', caption: null } }, 'document', null],
    ['figurinha', { stickerMessage: { url: 'u' } }, 'sticker', null],
    ['localização', { locationMessage: { degreesLatitude: -10.9, degreesLongitude: -37.07 } }, 'location', null],
    ['contato', { contactMessage: { displayName: 'Maria', vcard: 'BEGIN:VCARD…TEL:+5579…' } }, 'contact', null],
  ])('%s', (_n, message, type, text) => {
    const p = one(raw(message));
    expect(p).toMatchObject({ message_type: type, text });
    // Sem URL, chave de mídia, nome de arquivo, coordenadas ou vCard no evento (dado sem necessidade).
    expect(JSON.stringify(p)).not.toMatch(/mmg|mediaKey|RG-joao|-10\.9|VCARD|"url"/);
  });

  it('mensagem temporária e visualização única são desembrulhadas', () => {
    expect(one(raw({ ephemeralMessage: { message: { extendedTextMessage: { text: 'oi, quanto custa?' } } } }))).toMatchObject({
      message_type: 'text',
      text: 'oi, quanto custa?',
    });
    expect(one(raw({ viewOnceMessageV2: { message: { imageMessage: { caption: 'olha' } } } }))).toMatchObject({
      message_type: 'image',
      text: 'olha',
    });
  });

  it('encaminhada é marcada; não encaminhada não leva o campo', () => {
    expect(one(raw({ extendedTextMessage: { text: 'vejam isso', contextInfo: { isForwarded: true } } }))).toMatchObject({
      forwarded: true,
    });
    expect(one(raw({ conversation: 'oi' }))).not.toHaveProperty('forwarded');
  });
});

describe('cenários de entrada: ignorados com segurança', () => {
  it.each([
    ['grupo', { remoteJid: '120363000000000000@g.us', participant: CONTACT_JID }],
    ['status', { remoteJid: 'status@broadcast', participant: CONTACT_JID }],
    ['lista de transmissão', { remoteJid: '1763400000@broadcast' }],
    ['canal', { remoteJid: '120363000000000001@newsletter' }],
    ['do próprio número (fromMe)', { fromMe: true }],
  ])('%s', (_n, key) => {
    expect(one(raw({ conversation: 'SAIR' }, key))).toBeNull();
  });

  it('JID @lid sem senderPn: telefone nulo (o backend não adivinha o número)', () => {
    expect(one(raw({ conversation: 'oi' }, { remoteJid: '123456789012345@lid' }))).toMatchObject({ phone_e164: null });
    expect(
      one(raw({ conversation: 'oi' }, { remoteJid: '123456789012345@lid', senderPn: `${PHONE}@s.whatsapp.net` })),
    ).toMatchObject({ phone_e164: PHONE });
  });

  it('várias mensagens seguidas: todas viram evento, na ordem, sem dedupe indevido', () => {
    const batch = ['oi', 'tudo bem?', 'quanto custa um site?'].map((t) => raw({ conversation: t }));
    const out = new MessageNormalizer().received('notify', batch);
    expect(out.map((o) => o.payload.text)).toEqual(['oi', 'tudo bem?', 'quanto custa um site?']);
  });
});
