/**
 * Regras do detector determinístico de opt-out (pt-BR). Só dados: a lógica está em opt-out-detector.ts.
 *
 * Os padrões rodam sobre o texto NORMALIZADO por cláusula (minúsculas, sem acentos, abreviações
 * expandidas, pontuação → espaço, "." "," "?" "!" ";" e quebras de linha viram fronteira de cláusula).
 *
 * Precisão antes de cobertura em OPT_OUT: a supressão é imutável no banco, então OPT_OUT exige pedido
 * explícito; qualquer forma ambígua vai para POSSIBLE_OPT_OUT (revisão humana, sem supressão automática).
 */

export type OptOutVerdict = 'OPT_OUT' | 'POSSIBLE_OPT_OUT' | 'NONE';

export interface OptOutRule {
  id: string;
  verdict: Exclude<OptOutVerdict, 'NONE'>;
  pattern: RegExp;
}

/** Abreviações/gírias → forma canônica (token inteiro, depois da normalização). */
export const TOKEN_ALIASES: Record<string, string> = {
  n: 'nao',
  naum: 'nao',
  nao: 'nao',
  nn: 'nao',
  msg: 'mensagem',
  msgs: 'mensagens',
  mgs: 'mensagens',
  mensgem: 'mensagem',
  mensagen: 'mensagem',
  menssagem: 'mensagem',
  menssagens: 'mensagens',
  mensagems: 'mensagens',
  vc: 'voce',
  vcs: 'voces',
  q: 'que',
  pq: 'porque',
  pra: 'para',
  pro: 'para o',
  tb: 'tambem',
  td: 'tudo',
  mto: 'muito',
  num: 'numero',
  nr: 'numero',
  whats: 'whatsapp',
  zap: 'whatsapp',
  wpp: 'whatsapp',
  pfv: 'por favor',
  pf: 'por favor',
  pls: 'por favor',
  plz: 'por favor',
};

/** Mensagem inteira (sem cortesias) formada só por estes tokens → OPT_OUT. */
export const COMMAND_TOKENS = new Set([
  'stop',
  'sair',
  'parar',
  'pare',
  'parem',
  'cancelar',
  'descadastrar',
  'descadastra',
  'descadastre',
  'unsubscribe',
  'remover',
]);
/** Mensagem inteira só com estes → POSSIBLE (pode ser irritação, não pedido). */
export const SOFT_COMMAND_TOKENS = new Set(['chega', 'basta', 'para', 'cancela']);
/** Cortesias ignoradas na checagem de mensagem inteira. */
export const POLITENESS_TOKENS = new Set([
  'por',
  'favor',
  'obrigado',
  'obrigada',
  'obg',
  'valeu',
  'ok',
  'please',
  'grato',
  'grata',
  'agradeco',
  'ja',
  'agora',
]);

const CONTACT_NOUN =
  '(mensage(?:m|ns)|contato|contatos|ligacao|ligacoes|propagandas?|ofertas?|anuncios?|spam|promocoes|isso|nada|nenhuma mensagem)';
const SEND_VERB_INF =
  '(mandar|enviar|chamar|ligar|incomodar|perturbar|encher|escrever|mandarem|enviarem|mandando|enviando|ficar mandando|ficar enviando)';
const IMPERATIVE_SEND =
  '(mande|mandem|manda|envie|enviem|envia|chame|chamem|ligue|liguem|procure|procurem|contate|contatem|escreva|escrevam)';

/**
 * Guardas por cláusula, avaliados antes das regras. `NONE` = a cláusula não pode gerar opt-out
 * (negação do pedido); `POSSIBLE_OPT_OUT` = no máximo POSSIBLE (dor de terceiros, não do canal).
 */
export const OPT_OUT_GUARDS: { id: string; verdict: 'NONE' | 'POSSIBLE_OPT_OUT'; pattern: RegExp }[] = [
  {
    id: 'guard.negated_stop',
    verdict: 'NONE',
    pattern:
      /\bnao (quero|vou|precisa|precisam|preciso|e para|eh para) (\w+ ){0,2}(parar|pare|parem|sair|cancelar|descadastr\w*)\b/,
  },
  { id: 'guard.keep_sending', verdict: 'NONE', pattern: /\b(pode|podem|podes) continuar\b/ },
  {
    id: 'guard.conditional',
    verdict: 'POSSIBLE_OPT_OUT',
    pattern: /\b(consigo|posso|da para|tem como|e possivel|se (eu )?quiser|caso (eu )?queira)\b/,
  },
  {
    id: 'guard.third_party',
    verdict: 'POSSIBLE_OPT_OUT',
    pattern:
      /\b(de|dos|das|do|da) (clientes?|fornecedor\w*|concorrent\w*|banco|bancos|operadora|golpistas?|spammers?)\b|\b(no|pelo|via) (instagram|insta|direct|site|email|facebook)\b/,
  },
];

/**
 * Limites da mensagem inteira: outra cláusula concede ou adia o contato ("pode mandar mensagem",
 * "me chama amanhã", "prefiro…") → o pedido é parcial ou temporário: no máximo POSSIBLE.
 */
export const OPT_OUT_MESSAGE_CAPS: { id: string; pattern: RegExp }[] = [
  {
    id: 'cap.grants_contact',
    pattern: /\b(pode|podem|podes) (me )?(mandar|enviar|ligar|chamar|falar|escrever|continuar|mandando)\b|\bprefiro\b/,
  },
  {
    id: 'cap.defers_contact',
    pattern:
      /\bme (chama|chame|liga|ligue|procura|procure|manda|mande|escreve|escreva) (depois|amanha|mais tarde|outro dia|outra hora|semana que vem|na semana|no mes)\b|\b(mais tarde|outra hora|outro dia|semana que vem|depois) (a gente|voce|voces|me) (fala|conversa|chama|liga|manda)\b/,
  },
];

export const OPT_OUT_RULES: OptOutRule[] = [
  // --- pedido explícito (OPT_OUT) ---
  {
    id: 'optout.nao_quero_receber',
    verdict: 'OPT_OUT',
    pattern: new RegExp(
      `\\bnao (quero|desejo|queremos|gostaria de) (mais )?receber (mais )?(nenhuma )?(suas |essas |tuas )?${CONTACT_NOUN}\\b`,
    ),
  },
  {
    id: 'optout.nao_quero_mais_msg',
    verdict: 'OPT_OUT',
    pattern: /\bnao (quero|desejo|queremos) mais (mensage(?:m|ns)|contato|propagandas?|ofertas?|spam|ligacoes?)\b/,
  },
  {
    id: 'optout.nao_quero_ser_contatado',
    verdict: 'OPT_OUT',
    pattern:
      /\bnao (quero|desejo|queremos) (mais )?ser (mais )?(contatad[oa]s?|procurad[oa]s?|incomodad[oa]s?|perturbad[oa]s?|chamad[oa]s?|abordad[oa]s?)\b/,
  },
  {
    id: 'optout.pare_de_mandar',
    verdict: 'OPT_OUT',
    pattern: new RegExp(
      `\\b(pare|para|parem|parar) (de|com) (me |nos )?(${SEND_VERB_INF.slice(1, -1)}|essas? mensage\\w+|mensage\\w+|spam)\\b`,
    ),
  },
  {
    id: 'optout.nao_me_mande_mais',
    verdict: 'OPT_OUT',
    pattern: new RegExp(`\\bnao (me |nos )?${IMPERATIVE_SEND}( \\w+){0,2} mais\\b`),
  },
  {
    id: 'optout.nao_me_mande_msg',
    verdict: 'OPT_OUT',
    pattern:
      /\bnao (me |nos )?(mande|mandem|manda|envie|enviem|envia) (mais )?(mensage(?:m|ns)|nada|propagandas?|spam)\b/,
  },
  { id: 'optout.nao_entre_em_contato', verdict: 'OPT_OUT', pattern: /\bnao (entre|entrem|entra) (mais )?em contato\b/ },
  {
    id: 'optout.nao_me_incomode',
    verdict: 'OPT_OUT',
    // "não me incomode agora" é adiamento, não pedido de parar.
    pattern:
      /\bnao (me |nos )?(incomode|incomodem|perturbe|perturbem|encha|encham|enche)\b(?! (agora|hoje|no momento|neste momento|nesse momento)\b)/,
  },
  {
    id: 'optout.tire_da_lista',
    verdict: 'OPT_OUT',
    pattern:
      /\bme (tire|tira|tirem|remova|remove|removam|retire|retira|exclua|exclui|excluam|apague|apaga|delete|deleta|descadastre|descadastra) (da|dessa|desta|de sua|da sua|de seu|do seu|do|dos|das|desse|deste|de) (\w+ )?(lista|listas|base|cadastro|contatos|grupo|mailing|sistema|whatsapp|transmissao)\b/,
  },
  {
    id: 'optout.sair_da_lista',
    verdict: 'OPT_OUT',
    pattern:
      /\b(quero |queria |gostaria de |vou )?sair (da|dessa|desta) (sua |tua )?(lista|base|lista de transmissao)\b/,
  },
  {
    id: 'optout.remova_meu_numero',
    verdict: 'OPT_OUT',
    pattern:
      /\b(remova|remove|removam|retire|retira|exclua|exclui|excluam|apague|apaga|apaguem|tire|tira|tirem|delete|deleta|esqueca|esquece|esquecam) (o |esse |este )?(meu|nosso) (numero|contato|telefone|cadastro|whatsapp|celular|dados)\b/,
  },
  {
    id: 'optout.chega_de',
    verdict: 'OPT_OUT',
    pattern: /\bchega de (mensage\w+|propaganda\w*|spam|me mandar|mandar|ficar mandando|insistir|contato)\b/,
  },
  {
    id: 'optout.descadastrar',
    verdict: 'OPT_OUT',
    pattern: /\b(descadastr\w*|desinscrev\w*|unsubscribe|opt out|optout)\b/,
  },
  { id: 'optout.deixe_em_paz', verdict: 'OPT_OUT', pattern: /\bme (deixe|deixa|deixem) em paz\b/ },

  // --- contextual / ambíguo (POSSIBLE_OPT_OUT: humano decide) ---
  {
    id: 'possible.meta_question',
    verdict: 'POSSIBLE_OPT_OUT',
    pattern:
      /\b(como (faco|faz|eu faco|que faco) para (sair|parar de receber (suas |essas |as suas )?mensage\w+|nao receber mais)|se eu (digitar|mandar|escrever|responder) (sair|stop|parar|pare))\b/,
  },
  { id: 'possible.nao_quero_mais_final', verdict: 'POSSIBLE_OPT_OUT', pattern: /\bnao (quero|desejo) mais$/ },
  { id: 'possible.pare_com_isso', verdict: 'POSSIBLE_OPT_OUT', pattern: /\b(pare|para|parem) com isso\b/ },
  {
    id: 'possible.block_or_report',
    verdict: 'POSSIBLE_OPT_OUT',
    pattern:
      /\b(vou|irei) (te |lhe )?(bloquear|denunciar|reportar)\b|\b(isso e|e|eh) spam\b|\bprocon\b|\bdenunci\w+|\bbloque\w+ (seu|esse|este|o) (numero|contato)\b/,
  },
  {
    id: 'possible.who_gave_number',
    verdict: 'POSSIBLE_OPT_OUT',
    pattern:
      /\b(quem|onde|como) (te |lhe |voces |voce )?(deu|passou|conseguiu|conseguiram|pegou|pegaram|arrumou|arrumaram) (o )?(meu|esse|este) (numero|contato|telefone|whatsapp)\b/,
  },
  { id: 'possible.command_word_in_text', verdict: 'POSSIBLE_OPT_OUT', pattern: /\b(stop|unsubscribe)\b/ },
];
