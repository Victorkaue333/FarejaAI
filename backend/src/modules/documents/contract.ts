import { z } from 'zod';

import { formatBRL, type Payment } from './money';

/**
 * Modelo de contrato de prestação de serviços de criação de site (FR-CRM-005).
 * MODELO — revisar com advogado antes de usar. O texto das cláusulas está aqui; os campos editáveis
 * (partes, escopo, prazo, revisões, manutenção, foro, cláusulas extras) vêm do rascunho.
 */
export const CONTRACT_DISCLAIMER = 'MODELO — revisar com advogado antes de usar';

const txt = (max: number) => z.string().trim().max(max);
const uf = z.union([z.literal(''), z.string().regex(/^[A-Z]{2}$/)]);
export const PartyZ = z.strictObject({
  name: txt(200),
  /** CPF (11) ou CNPJ (14) só dígitos. */
  tax_id: z
    .string()
    .regex(/^(\d{11}|\d{14})$/)
    .nullable(),
  address: txt(300).nullable(),
  city: txt(80).nullable(),
  state: uf.nullable(),
  email: txt(200).nullable(),
  phone: txt(40).nullable(),
  representative: txt(200).nullable(),
});
export type Party = z.infer<typeof PartyZ>;

/** Campos que a pessoa edita antes de emitir. Valor e pagamento vêm da proposta aceita e não mudam aqui. */
export const ContractEditableZ = z.strictObject({
  contractor: PartyZ,
  client: PartyZ,
  object: txt(500),
  scope: z.array(z.string().trim().min(1).max(300)).max(60),
  lead_time_text: txt(200),
  revisions: z.number().int().min(0).max(20),
  maintenance_text: txt(300).nullable(),
  forum_city: txt(80),
  forum_state: uf,
  extra_clauses: txt(5000).nullable(),
});
export type ContractEditable = z.infer<typeof ContractEditableZ>;

export interface ContractFields extends ContractEditable {
  proposal_number: string | null;
  total_cents: number;
  payment: Payment;
  installments: { label: string; amount_cents: number }[];
  payment_label: string;
  pix_key: string | null;
}

/** O que falta para emitir (lista vazia = pode emitir). */
export function missingForIssue(f: ContractEditable): string[] {
  const missing: [boolean, string][] = [
    [!f.contractor.name, 'contractor.name'],
    [!f.client.name, 'client.name'],
    [!f.object, 'object'],
    [!f.lead_time_text, 'lead_time_text'],
    [!f.forum_city, 'forum_city'],
    [!f.forum_state, 'forum_state'],
  ];
  return missing.filter(([m]) => m).map(([, k]) => k);
}

/** "3 rodadas de revisão" no escopo da proposta → 3; ausente → 2 (padrão dos pacotes). */
export const revisionsFrom = (scope: string[]) => {
  for (const s of scope) {
    const m = /(\d+)\s+rodadas?\s+de\s+revis/i.exec(s);
    if (m) return Math.min(20, Number(m[1]));
  }
  return 2;
};

export const formatTaxId = (d: string | null) =>
  !d
    ? null
    : d.length === 11
      ? `CPF ${d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')}`
      : `CNPJ ${d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')}`;

const partyLine = (p: Party, role: string) =>
  [
    `${role}: ${p.name}`,
    formatTaxId(p.tax_id),
    p.address,
    [p.city, p.state].filter(Boolean).join('/') || null,
    p.email && `e-mail ${p.email}`,
    p.phone && `telefone ${p.phone}`,
    p.representative && `representado(a) por ${p.representative}`,
  ]
    .filter(Boolean)
    .join(', ') + '.';

export interface Clause {
  title: string;
  paragraphs: string[];
  list?: string[];
}

/** Cláusulas em pt-BR, na ordem do contrato. */
export function contractClauses(f: ContractFields): Clause[] {
  const clauses: Clause[] = [
    {
      title: 'Das partes',
      paragraphs: [
        partyLine(f.contractor, 'CONTRATADO'),
        partyLine(f.client, 'CONTRATANTE'),
        'As partes acima identificadas celebram este contrato de prestação de serviços, que se rege pelas cláusulas a seguir.',
      ],
    },
    {
      title: 'Do objeto',
      paragraphs: [
        `O CONTRATADO prestará ao CONTRATANTE o serviço de ${f.object}${f.proposal_number ? `, conforme a proposta ${f.proposal_number} aceita pelo CONTRATANTE` : ''}, com o escopo abaixo. O que não estiver listado não faz parte deste contrato e, se pedido, será orçado à parte.`,
      ],
      list: f.scope,
    },
    {
      title: 'Do prazo',
      paragraphs: [
        `O prazo de entrega é de ${f.lead_time_text}, contado a partir do recebimento de todo o material necessário (textos, logotipo, fotos, informações de contato e acessos) enviado pelo CONTRATANTE.`,
        'Atrasos no envio do material, nas respostas ou nas aprovações do CONTRATANTE prorrogam o prazo pelo mesmo período.',
      ],
    },
    {
      title: 'Do valor e da forma de pagamento',
      paragraphs: [
        `Pelo serviço, o CONTRATANTE pagará ao CONTRATADO o valor total de ${formatBRL(f.total_cents)}, na seguinte forma: ${f.payment_label}.`,
        ...(f.pix_key ? [`Os pagamentos podem ser feitos por Pix, na chave ${f.pix_key}.`] : []),
        'O atraso no pagamento suspende a execução e a publicação do serviço até a regularização.',
      ],
      list: f.installments.map((i) => `${i.label}: ${formatBRL(i.amount_cents)}`),
    },
    {
      title: 'Das revisões',
      paragraphs: [
        `Estão incluídas ${f.revisions} rodada(s) de revisão sobre o material entregue. Cada rodada reúne, em uma única lista, os ajustes pedidos pelo CONTRATANTE. Revisões adicionais ou mudanças de escopo serão orçadas à parte.`,
      ],
    },
    {
      title: 'Das obrigações do CONTRATADO',
      paragraphs: [
        'Executar o serviço com qualidade técnica e dentro do prazo; manter o CONTRATANTE informado do andamento; guardar sigilo sobre as informações recebidas; publicar o site no domínio do CONTRATANTE após a aprovação.',
      ],
    },
    {
      title: 'Das obrigações do CONTRATANTE',
      paragraphs: [
        'Enviar o material necessário e responder às solicitações em tempo hábil; garantir que possui o direito de uso de textos, imagens e marcas fornecidos; efetuar os pagamentos nas datas combinadas; manter o domínio ativo e em seu nome.',
      ],
    },
    {
      title: 'Da propriedade',
      paragraphs: [
        'O domínio é registrado em nome do CONTRATANTE, que é o seu titular. Os arquivos e o conteúdo do site são entregues ao CONTRATANTE após a quitação integral do valor deste contrato. Ferramentas, bibliotecas e componentes de terceiros seguem as licenças de seus autores.',
      ],
    },
    {
      title: 'Da hospedagem e da manutenção',
      paragraphs: [
        f.maintenance_text
          ? `Fica contratada a hospedagem e manutenção: ${f.maintenance_text}. Pode ser cancelada pelo CONTRATANTE com 30 dias de aviso, recebendo os arquivos do site, desde que quitado este contrato.`
          : 'Hospedagem e manutenção mensal não fazem parte deste contrato e podem ser contratadas à parte.',
      ],
    },
    {
      title: 'Do cancelamento',
      paragraphs: [
        'Qualquer parte pode cancelar este contrato por escrito. Se o CONTRATANTE cancelar depois de iniciado o trabalho, os valores pagos correspondentes ao que já foi executado não serão devolvidos; se o CONTRATADO cancelar sem motivo, devolverá os valores recebidos pelo que não foi entregue.',
      ],
    },
    {
      title: 'Da proteção de dados (LGPD)',
      paragraphs: [
        'As partes cumprirão a Lei nº 13.709/2018 (LGPD). O CONTRATANTE é o controlador dos dados pessoais coletados pelo site (formulários, contatos, cookies) e define as finalidades do tratamento; o CONTRATADO atua como operador, tratando esses dados apenas para executar este contrato, com medidas de segurança adequadas, e comunicará ao CONTRATANTE qualquer incidente que tomar conhecimento.',
      ],
    },
  ];
  if (f.extra_clauses) clauses.push({ title: 'Disposições adicionais', paragraphs: f.extra_clauses.split(/\n{2,}/) });
  clauses.push({
    title: 'Do foro',
    paragraphs: [
      `Fica eleito o foro da comarca de ${f.forum_city}/${f.forum_state} para resolver qualquer questão deste contrato, com renúncia a qualquer outro.`,
    ],
  });
  return clauses;
}
