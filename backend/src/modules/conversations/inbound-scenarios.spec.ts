import { describe, expect, it } from 'vitest';

import { detectOptOut } from '../compliance/opt-out-detector';
import { asksIfAutomated } from '../campaigns/campaign-rules';
import { decide, type DecisionInput } from './decision-engine';
import {
  asksWhoIsWriting,
  detectOptOutInBlock,
  honestNumberOriginReply,
  inboundBody,
  isSignalOnly,
  latestContactBlock,
  needsHumanForMedia,
  phoneVariants,
} from './inbound-scenarios';

// Matriz: docs/reports/fase-1.4/conversas-cenarios.md (cenários 1–7; o 8, pós-venda, está em post-sale.int.ts).

describe('1. reação', () => {
  it('é sinal, aparece como aviso legível e nunca como texto cru do protocolo', () => {
    expect(isSignalOnly('reaction')).toBe(true);
    expect(inboundBody({ message_type: 'reaction', text: '👍' })).toBe('Reagiu com 👍');
    expect(inboundBody({ message_type: 'reaction', text: '' })).toBe('Removeu a reação');
    expect(inboundBody({ message_type: 'reaction', text: '👍' })).not.toMatch(/reactionMessage|\[reaction\]/);
  });

  it('👎 e 😡 não são opt-out por si', () => {
    for (const emoji of ['👎', '😡', '🤬']) expect(detectOptOut(emoji).verdict).toBe('NONE');
  });
});

describe('2. mídia', () => {
  it.each([
    ['audio', null, '[Áudio recebido]', true],
    ['image', 'quanto custa um assim?', '[Imagem] quanto custa um assim?', false],
    ['image', null, '[Imagem]', true],
    ['video', null, '[Vídeo]', true],
    ['document', null, '[Documento]', true],
    ['sticker', null, '[Figurinha]', false],
    ['location', null, '[Localização compartilhada]', true],
    ['contact', null, '[Contato compartilhado]', true],
    ['other', null, '[Mensagem de tipo não suportado]', false],
  ] as const)('%s (legenda %s)', (type, text, body, human) => {
    expect(inboundBody({ message_type: type, text })).toBe(body);
    expect(needsHumanForMedia(type, text)).toBe(human);
    expect(isSignalOnly(type)).toBe(false);
  });
});

describe('3. editada, apagada, encaminhada, rajada', () => {
  it('editada leva o texto novo; apagada é sinal; encaminhada é marcada', () => {
    expect(inboundBody({ message_type: 'edit', text: 'me tira da lista' })).toBe('[Editada] me tira da lista');
    expect(detectOptOut(inboundBody({ message_type: 'edit', text: 'me tira da lista' })).verdict).toBe('OPT_OUT');
    expect(isSignalOnly('revoke')).toBe(true);
    expect(inboundBody({ message_type: 'revoke', text: null })).toBe('Apagou uma mensagem');
    expect(inboundBody({ message_type: 'text', text: 'olha isso', forwarded: true })).toBe('[Encaminhada] olha isso');
  });

  const m = (direction: 'INBOUND' | 'OUTBOUND', authorKind: string, body: string) => ({ direction, authorKind, body });

  it('rajada: junta as mensagens do contato desde a nossa última, sem perder nenhuma; reação não interrompe', () => {
    const recentDesc = [
      m('INBOUND', 'CONTACT', 'quanto custa?'),
      m('INBOUND', 'SYSTEM', 'Reagiu com 👍'),
      m('INBOUND', 'CONTACT', 'tudo bem?'),
      m('INBOUND', 'CONTACT', 'oi'),
      m('OUTBOUND', 'AGENT', 'Olá! Vi sua loja…'),
      m('INBOUND', 'CONTACT', 'antiga'),
    ];
    const { block, older } = latestContactBlock(recentDesc);
    expect(block.map((x) => x.body)).toEqual(['quanto custa?', 'tudo bem?', 'oi']);
    expect(older.map((x) => x.body)).toEqual(['Olá! Vi sua loja…', 'antiga']);
  });

  it('só reação depois da nossa mensagem: avalia o último bloco real do contato', () => {
    const { block } = latestContactBlock([
      m('INBOUND', 'SYSTEM', 'Reagiu com ❤️'),
      m('OUTBOUND', 'HUMAN', 'Segue a proposta'),
      m('INBOUND', 'CONTACT', 'manda a proposta'),
    ]);
    expect(block.map((x) => x.body)).toEqual(['manda a proposta']);
    expect(latestContactBlock([m('INBOUND', 'SYSTEM', 'Reagiu com 👍')]).block).toEqual([]);
  });

  it('opt-out na rajada vence, mesmo com outra mensagem depois ou quebrado em duas', () => {
    expect(detectOptOutInBlock(['SAIR', 'obrigado']).verdict).toBe('OPT_OUT');
    expect(detectOptOutInBlock(['oi', 'me tira da lista']).verdict).toBe('OPT_OUT');
    expect(detectOptOutInBlock(['oi', 'quanto custa?']).verdict).toBe('NONE');
  });
});

describe('4. pedidos do cliente (parte determinística do backend)', () => {
  it.each(['é robô?', 'vc é um bot?', 'quem é você?', 'quem fala?', 'quem e vc', 'quem é?'])(
    '"%s" → revisão humana obrigatória (nunca resposta automática)',
    (text) => {
      expect(asksIfAutomated(text) || asksWhoIsWriting(text)).toBe(true);
    },
  );

  it.each(['quem é o responsável pelo site?', 'quanto custa?', 'quem decide é meu sócio'])(
    '"%s" não é pergunta de identidade',
    (t) => {
      expect(asksWhoIsWriting(t)).toBe(false);
    },
  );

  it('"como conseguiu meu número?" → possível opt-out (humano) com resposta honesta sugerida', () => {
    for (const t of ['como vc conseguiu meu numero?', 'quem te passou meu contato?', 'onde vcs pegaram meu whats?'])
      expect(detectOptOut(t)).toMatchObject({ verdict: 'POSSIBLE_OPT_OUT', matched_rule: 'possible.who_gave_number' });
    expect(honestNumberOriginReply(true)).toMatch(/cadastro público.*mapas.*não receber mais mensagens/s);
    expect(honestNumberOriginReply(false)).toMatch(/cadastrado pela nossa equipe/);
  });
});

describe('5. recusa e opt-out em variações', () => {
  it.each([
    ['não tenho interesse', 'NONE'],
    ['agora não', 'NONE'],
    ['agora nao, to sem tempo', 'NONE'],
    ['não', 'NONE'],
    ['👎', 'NONE'],
    ['me tira da lista', 'OPT_OUT'],
    ['me tira dessa lista ai', 'OPT_OUT'],
    ['para de mandar', 'OPT_OUT'],
    ['para de mandar msg pfv', 'OPT_OUT'],
    ['SAIR', 'OPT_OUT'],
    ['sair', 'OPT_OUT'],
    ['nao quero mais receber mensagem', 'OPT_OUT'],
    ['naum me manda mais nada', 'OPT_OUT'],
  ] as const)('"%s" → %s', (text, verdict) => {
    expect(detectOptOut(text).verdict).toBe(verdict);
  });

  it('áudio (sem texto) nunca é avaliado como opt-out: vai para humano', () => {
    expect(needsHumanForMedia('audio', null)).toBe(true);
  });

  const base: DecisionInput = {
    suppressed: false,
    conversationState: 'AI_ACTIVE',
    classification: null,
    suggestion: null,
    aiFailed: false,
    confidenceThreshold: 0.7,
    channelPolicy: { allowed: true },
    autoReplyEnabled: false,
  };

  it('opt-out determinístico vence qualquer outra regra (inclusive conversa com humano)', () => {
    expect(decide({ ...base, optOut: 'OPT_OUT', conversationState: 'HUMAN_ACTIVE' })).toMatchObject({
      action: 'STOP',
      rule: 1,
      optOut: true,
    });
  });

  it('possível opt-out ("como conseguiu meu número") → HANDOFF POLICY_BLOCK, sem supressão', () => {
    const d = decide({ ...base, optOut: 'POSSIBLE_OPT_OUT' });
    expect(d).toMatchObject({ action: 'HANDOFF', handoffReason: 'POLICY_BLOCK' });
    expect(d.optOut).toBeUndefined();
  });
});

describe('6. número em outro formato (nono dígito)', () => {
  it.each([
    ['+557988887777', ['+557988887777', '+5579988887777']],
    ['+5579988887777', ['+5579988887777', '+557988887777']],
    ['+551133334444', ['+551133334444']], // fixo: sem variação
    ['+5511912345678', ['+5511912345678']], // 9 seguido de 1: não existe sem o 9
    ['+14155550123', ['+14155550123']], // fora do Brasil
  ])('%s', (phone, variants) => {
    expect(phoneVariants(phone)).toEqual(variants);
  });
});
