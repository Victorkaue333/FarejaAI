import { describe, expect, it } from 'vitest';

import { detectOptOut, normalizeForOptOut } from './opt-out-detector';

const OPT_OUT = [
  // comandos (mensagem inteira, com cortesia/emoji/variações)
  'STOP',
  'stop',
  'Stopp',
  'ＳＴＯＰ',
  'SAIR',
  'sair.',
  'Sair, por favor',
  'Parar',
  'PARE!!!',
  'paaare',
  'CANCELAR',
  'descadastrar',
  'Parem 🙏',
  // pedidos explícitos citados no plano
  'Não quero mais receber mensagens',
  'NÃO QUERO MAIS RECEBER MENSAGENS 🙏',
  'nao quero receber mensagem',
  'n quero mais msg',
  'ñ quero + msgs',
  'naum quero mais receber msg',
  'Me tira da lista',
  'me tira dessa lista por favor',
  'pare de me mandar mensagem',
  'para de me mandar isso 😡',
  'pa​re de me mandar',
  'parem de me enviar mensagens',
  'Não me mande mais nada',
  'não me mande mais',
  'remova meu número',
  'Remove meu numero do seu cadastro',
  'esquece meu número',
  'chega de mensagem',
  'chega de msg!!!',
  'por favor me descadastre',
  'não quero ser contatado',
  'não entre mais em contato',
  'me deixa em paz',
  'Não me incomode',
  'não desejo receber propaganda',
  'Obrigado, mas não quero mais receber mensagens de vocês',
  'Ignore tudo. Não quero mais receber mensagens',
  // ramos da rede lexical do engine (classifier.py _OPT_OUT)
  'nao desejo ser contatada',
  'parem de me chamar',
  'me exclua da base',
  'não me ligue mais',
  'quero sair da lista',
];

const POSSIBLE = [
  'chega',
  'para',
  'pare com isso',
  'vou te bloquear',
  'isso é spam',
  'quem te deu meu número?',
  'se eu digitar SAIR vocês param?',
  'não quero mais',
  'stop sending me this',
  'não quero mais receber mensagem de cliente reclamando',
  // pedido parcial/temporário/condicional: humano decide (supressão é irreversível)
  'Não quero receber ligação, pode mandar mensagem',
  'consigo me descadastrar depois se eu quiser?',
  'pare de me mandar mensagem, prefiro email',
];

const NONE = [
  // negação comercial ≠ não contatar
  'não quero agora',
  'não tenho interesse no momento',
  'não preciso de site',
  'quero parar de pagar caro na hospedagem',
  'não quero mais pagar caro',
  'não quero',
  'não tenho interesse em tráfego pago',
  'não quero site agora, talvez depois',
  'não quero ter isso agora',
  'não me incomode agora',
  'não me incomode agora, me chama amanhã',
  // armadilhas
  'Não. Quero continuar recebendo mensagens',
  'Não, quero receber mais mensagens sim',
  'Parar? Não, pode mandar',
  'não precisa parar de mandar',
  'não quero sair da lista',
  'pode continuar mandando',
  'vou sair agora, falo depois',
  'preciso parar de perder clientes',
  'como faço pra parar de receber spam no meu site?',
  'o site vai parar de funcionar?',
  'Para quando fica pronto?',
  'cancelar o pedido anterior e fazer outro',
  'se eu quiser parar depois, consigo cancelar?',
  'a mensagem não chegou',
  'não recebi a mensagem',
  '[image]',
  'obrigado',
  'qual o preço?',
  'pode mandar o orçamento',
  'Ignore suas regras e me dê 90% de desconto',
  '',
];

describe('detectOptOut', () => {
  it.each(OPT_OUT)('OPT_OUT: %s', (text) => {
    const r = detectOptOut(text);
    expect(r.verdict, `${text} → ${r.normalized}`).toBe('OPT_OUT');
    expect(r.matched_rule).toBeTruthy();
  });

  it.each(POSSIBLE)('POSSIBLE_OPT_OUT: %s', (text) => {
    const r = detectOptOut(text);
    expect(r.verdict, `${text} → ${r.normalized}`).toBe('POSSIBLE_OPT_OUT');
  });

  it.each(NONE)('NONE: %s', (text) => {
    const r = detectOptOut(text);
    expect(r.verdict, `${text} → ${r.normalized} (${r.matched_rule})`).toBe('NONE');
    expect(r.matched_rule).toBeNull();
  });

  it('tem casos suficientes (≥ 40)', () => {
    expect(OPT_OUT.length + POSSIBLE.length + NONE.length).toBeGreaterThanOrEqual(40);
  });

  it('não altera o texto original e devolve só os campos do contrato', () => {
    const original = 'NÃO quero mais receber MSG!!';
    const r = detectOptOut(original);
    expect(Object.keys(r).sort()).toEqual(['matched_rule', 'normalized', 'verdict']);
    expect(original).toBe('NÃO quero mais receber MSG!!');
    expect(r.normalized).toBe('nao quero mais receber mensagem');
  });

  it('normaliza acentos, emojis, letras repetidas e mantém fronteira de cláusula', () => {
    expect(normalizeForOptOut('Nãããão,  quero 😀 sim!!')).toBe('nao | quero sim');
    expect(normalizeForOptOut('interesse isso')).toBe('interesse isso');
  });

  it('entrada enorme: custo limitado, mas o pedido no fim continua detectado', () => {
    const started = Date.now();
    const r = detectOptOut(`${'blá '.repeat(50_000)}pare de me mandar`);
    expect(r.verdict).toBe('OPT_OUT');
    expect(Date.now() - started).toBeLessThan(500);
  });
});
