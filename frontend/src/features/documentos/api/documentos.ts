import { parseWire, toOpportunity, wire } from '@/lib/api/adapters';
import { apiFetch, newId } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import type { Lead } from '@/lib/api/provisional';
import { API_URL, isMock } from '@/lib/env';
import { defaultOpportunityTitle, listOpportunities } from '@/features/crm/api/crm';
import { mockLeads, mockOpportunities } from '@/features/crm/mocks/leads';
import {
  type ContractStatus,
  installments,
  type Payment,
  paymentLabel,
  type ProposalStatus,
  totals,
} from '../lib/documentos-lib';
import { mockDocs as store } from '../mocks/documentos';

// --- tipos (docs/contracts/openapi.backend.v1.yaml: Brand, ProposalBuild, Proposal, Contract, DocumentItem) ---

export interface Brand {
  legal_name: string | null;
  trade_name: string | null;
  tax_id: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  whatsapp: string | null;
  website: string | null;
  pix_key: string | null;
  primary_color: string;
  logo_data_url: string | null;
  updated_at: string | null;
}
export type BrandInput = Partial<Omit<Brand, 'logo_data_url' | 'updated_at'>> & {
  /** Versão em que a edição começou: o servidor recusa (409 STALE_WRITE) se outra aba salvou antes. */
  expected_updated_at?: string | null;
};

export interface CatalogOption {
  service_id: string;
  name: string;
  price_text: string | null;
  /** null = preço do catálogo não é um valor único: a pessoa digita. */
  unit_price_cents: number | null;
  recurring: boolean;
  lead_time_text: string | null;
  includes: string[];
}
export interface CatalogOptions {
  services: CatalogOption[];
  discount_policy: { max_percent: number; condition: string } | null;
  includes_source: string | null;
}

export interface ProposalLine {
  service_id: string | null;
  description: string;
  includes: string[];
  lead_time_text: string | null;
  quantity: number;
  unit_price_cents: number;
  recurring: boolean;
}
export interface ProposalClient {
  name: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
}
export interface ProposalInput {
  title?: string;
  client: ProposalClient;
  lines: ProposalLine[];
  discount_percent: number;
  payment: Payment;
  valid_days: number;
  notes: string | null;
}
export interface Proposal {
  id: string;
  number: string | null;
  opportunity_id: string;
  lead_id: string;
  title: string;
  status: ProposalStatus;
  amount: number;
  currency: 'BRL';
  valid_until: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
  details:
    | (Omit<ProposalInput, 'title' | 'client'> & {
        client: ProposalClient & { name: string };
        subtotal_cents: number;
        discount_cents: number;
        total_cents: number;
        monthly_cents: number;
        installments: { label: string; amount_cents: number }[];
        payment_label: string;
      })
    | null;
  whatsapp_message: string | null;
}

export interface Party {
  name: string;
  tax_id: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  phone: string | null;
  representative: string | null;
}
export interface ContractEditable {
  contractor: Party;
  client: Party;
  object: string;
  scope: string[];
  lead_time_text: string;
  revisions: number;
  maintenance_text: string | null;
  forum_city: string;
  forum_state: string;
  extra_clauses: string | null;
}
export interface Contract {
  id: string;
  number: string;
  proposal_id: string;
  opportunity_id: string;
  lead_id: string;
  status: ContractStatus;
  fields: ContractEditable & {
    proposal_number: string | null;
    total_cents: number;
    payment_label: string;
    installments: { label: string; amount_cents: number }[];
  };
  current_version: number;
  versions: { version: number; pdf_sha256: string; issued_at: string; issued_by_user_id: string }[];
  signed_pdf_sha256: string | null;
  signed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}
export interface DocumentItem {
  kind: 'proposal' | 'contract';
  id: string;
  number: string | null;
  title: string;
  status: ProposalStatus | ContractStatus;
  client_name: string | null;
  lead_id: string;
  opportunity_id: string;
  proposal_id: string;
  amount_cents: number;
  version: number | null;
  has_signed_pdf: boolean;
  created_at: string;
  updated_at: string;
}
export interface DocumentFilters {
  kind?: 'proposal' | 'contract';
  status?: string;
  lead_id?: string;
}

const now = () => new Date().toISOString();
const notFound = (what: string) => mockProblem(404, 'NOT_FOUND', `${what} não encontrado`);
const nextNumber = (kind: 'PROP' | 'CONT') =>
  `${kind}-${new Date().getFullYear()}-${String(++store.seq[kind]).padStart(4, '0')}`;

// --- marca (FR-ADMIN-004) ---

export async function getBrand(): Promise<Brand> {
  if (isMock()) return mockDelay(() => store.brand);
  return apiFetch<Brand>('/v1/settings/brand');
}
export async function putBrand(input: BrandInput): Promise<Brand> {
  if (isMock()) {
    const { expected_updated_at: expected, ...fields } = input;
    // Mesmo contrato do servidor: outra aba salvou depois da versão aberta → 409.
    if (expected !== undefined && expected !== store.brand.updated_at)
      mockProblem(409, 'STALE_WRITE', 'Outra pessoa salvou antes de você');
    return mockDelay(() => (store.brand = { ...store.brand, ...fields, updated_at: now() }));
  }
  return apiFetch<Brand>('/v1/settings/brand', { method: 'PUT', body: input });
}
export async function uploadLogo(file: File): Promise<Brand> {
  if (!['image/png', 'image/jpeg'].includes(file.type))
    return mockProblem(422, 'LOGO_TYPE_INVALID', 'Formato inválido', 'Use PNG ou JPG.');
  if (file.size > 1024 * 1024)
    return mockProblem(
      413,
      'LOGO_TOO_LARGE',
      'Arquivo grande demais',
      'O logotipo pode ter até 1 MB.',
    );
  if (isMock()) {
    const data = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
    return mockDelay(
      () => (store.brand = { ...store.brand, logo_data_url: data, updated_at: now() }),
    );
  }
  const form = new FormData();
  form.append('file', file);
  return apiFetch<Brand>('/v1/settings/brand/logo', { method: 'POST', body: form });
}

// --- propostas (FR-CRM-004) ---

export async function getCatalogOptions(): Promise<CatalogOptions> {
  if (isMock()) return mockDelay(() => store.options);
  return apiFetch<CatalogOptions>('/v1/proposals/catalog-options');
}

/** Oportunidade do lead (cria uma, com título genérico, se ainda não houver — ADR-04, compl. 2). */
async function ensureOpportunity(lead: Lead): Promise<string> {
  const confirmed = lead.identity_source === 'confirmed' ? (lead.confirmed_name ?? null) : null;
  if (!isMock()) {
    const open = (await listOpportunities()).find(
      (o) => o.lead_id === lead.id && o.stage !== 'WON' && o.stage !== 'LOST',
    );
    if (open) return open.id;
    const created = await apiFetch<unknown>('/v1/opportunities', {
      method: 'POST',
      body: { lead_id: lead.id, title: defaultOpportunityTitle(confirmed) },
      idempotencyKey: newId(),
    });
    return toOpportunity(parseWire(wire.opportunity, created, 'A oportunidade criada'), lead).id;
  }
  let o = mockOpportunities.find((x) => x.lead_id === lead.id);
  if (!o) {
    o = {
      id: newId(),
      lead_id: lead.id,
      lead,
      title: defaultOpportunityTitle(confirmed),
      value_amount: null,
      currency: 'BRL',
      next_action: null,
      last_contact_at: null,
      activities: [],
      studio_project_id: null,
    };
    mockOpportunities.push(o);
  }
  return o.id;
}

function whatsappText(number: string, d: NonNullable<Proposal['details']>, validUntil: string) {
  const issuer = store.brand.trade_name ?? 'nossa empresa';
  const fmt = (c: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(c / 100);
  return [
    `Olá${d.client.contact_name ? `, ${d.client.contact_name}` : ''}! Segue a proposta ${number} da ${issuer} para ${d.client.name}:`,
    ...d.lines.map(
      (l) =>
        `• ${l.description}: ${fmt(l.quantity * l.unit_price_cents)}${l.recurring ? '/mês' : ''}`,
    ),
    `Total: ${fmt(d.total_cents)} (${d.payment_label})`,
    ...(d.monthly_cents ? [`Mensalidade: ${fmt(d.monthly_cents)}/mês a partir da publicação`] : []),
    `Válida até ${new Date(validUntil).toLocaleDateString('pt-BR')}.`,
    'O PDF com tudo o que está incluído segue em anexo. Qualquer dúvida, é só me chamar por aqui.',
  ].join('\n');
}

/** POST /v1/proposals: monta a proposta a partir do catálogo; o backend valida preço e desconto. */
export async function buildProposal(lead: Lead, input: ProposalInput): Promise<Proposal> {
  const opportunity_id = await ensureOpportunity(lead);
  if (!isMock())
    return apiFetch<Proposal>('/v1/proposals', {
      method: 'POST',
      body: { ...input, opportunity_id },
      idempotencyKey: newId(),
    });

  await mockDelay(null, 300);
  const name =
    input.client.name ?? (lead.identity_source === 'confirmed' ? lead.confirmed_name : null);
  if (!name)
    return mockProblem(
      422,
      'CLIENT_NAME_REQUIRED',
      'Nome do cliente',
      'Confirme o nome do lead ou digite o nome do cliente.',
    );
  if (input.discount_percent > (store.options.discount_policy?.max_percent ?? 0))
    return mockProblem(
      422,
      'DISCOUNT_NOT_ALLOWED',
      'Desconto fora da política',
      'O catálogo não tem política de desconto.',
    );
  const t = totals(input.lines, input.discount_percent);
  const validUntil = new Date(Date.now() + input.valid_days * 86_400_000).toISOString();
  const number = nextNumber('PROP');
  const details = {
    ...input,
    client: { ...input.client, name },
    ...t,
    installments: installments(t.total_cents, input.payment),
    payment_label: paymentLabel(t.total_cents, input.payment),
  };
  const p: Proposal = {
    id: newId(),
    number,
    opportunity_id,
    lead_id: lead.id,
    title: input.title ?? `Proposta — ${name}`,
    status: 'DRAFT',
    amount: t.total_cents / 100,
    currency: 'BRL',
    valid_until: validUntil,
    sent_at: null,
    created_at: now(),
    updated_at: now(),
    details,
    whatsapp_message: whatsappText(number, details, validUntil),
  };
  store.proposals.unshift(p);
  const opp = mockOpportunities.find((o) => o.id === opportunity_id);
  if (opp) opp.value_amount = p.amount;
  if (lead.status === 'INTERESTED' || lead.status === 'REPLIED') lead.status = 'PROPOSAL';
  return structuredClone(p);
}

export async function getProposal(id: string): Promise<Proposal> {
  if (isMock())
    return mockDelay(() => store.proposals.find((p) => p.id === id) ?? notFound('Proposta'));
  return apiFetch<Proposal>(`/v1/proposals/${id}`);
}

const PROPOSAL_MOVES: Record<string, string[]> = {
  DRAFT: ['SENT'],
  SENT: ['ACCEPTED', 'REJECTED'],
};
export async function setProposalStatus(id: string, to: 'SENT' | 'ACCEPTED' | 'REJECTED') {
  if (!isMock())
    return apiFetch<Proposal>(`/v1/proposals/${id}/status`, { method: 'PATCH', body: { to } });
  await mockDelay(null, 200);
  const p = store.proposals.find((x) => x.id === id) ?? notFound('Proposta');
  if (!PROPOSAL_MOVES[p.status]?.includes(to))
    return mockProblem(409, 'PROPOSAL_STATUS_INVALID', 'Transição inválida');
  Object.assign(p, { status: to, updated_at: now(), ...(to === 'SENT' && { sent_at: now() }) });
  // Como o backend: recusada leva o card para Perdido (aceita fica em Proposta: NEGOTIATION → PROPOSAL).
  const lead = mockLeads.find((l) => l.id === p.lead_id);
  if (to === 'REJECTED' && lead && !['WON', 'LOST', 'OPTED_OUT'].includes(lead.status))
    Object.assign(lead, { status: 'LOST', updated_at: now() });
  return structuredClone(p);
}

// --- contratos (FR-CRM-005) ---

export async function createContract(proposalId: string): Promise<Contract> {
  if (!isMock())
    return apiFetch<Contract>(`/v1/proposals/${proposalId}/contracts`, { method: 'POST' });
  await mockDelay(null, 300);
  const p = store.proposals.find((x) => x.id === proposalId) ?? notFound('Proposta');
  if (p.status !== 'ACCEPTED' || !p.details)
    return mockProblem(409, 'PROPOSAL_NOT_ACCEPTED', 'Proposta não aceita');
  if (store.contracts.some((c) => c.proposal_id === proposalId && c.status !== 'CANCELLED'))
    return mockProblem(409, 'CONTRACT_EXISTS', 'Contrato já existe');
  const d = p.details;
  const b = store.brand;
  const once = d.lines.filter((l) => !l.recurring);
  const monthly = d.lines.find((l) => l.recurring);
  const scope = d.lines.flatMap((l) => (l.includes.length ? l.includes : [l.description]));
  const c: Contract = {
    id: newId(),
    number: nextNumber('CONT'),
    proposal_id: p.id,
    opportunity_id: p.opportunity_id,
    lead_id: p.lead_id,
    status: 'DRAFT',
    fields: {
      contractor: {
        name: b.legal_name ?? b.trade_name ?? '',
        tax_id: b.tax_id,
        address: null,
        city: b.city,
        state: b.state,
        email: b.email,
        phone: b.whatsapp,
        representative: null,
      },
      client: {
        name: d.client.name,
        tax_id: null,
        address: null,
        city: null,
        state: null,
        email: d.client.email,
        phone: d.client.phone,
        representative: d.client.contact_name,
      },
      object: `criação de ${once.map((l) => l.description).join(', ')}`,
      scope,
      lead_time_text: once.find((l) => l.lead_time_text)?.lead_time_text ?? '',
      revisions: Number(/(\d+)\s+rodadas?/.exec(scope.join(' '))?.[1] ?? 2),
      maintenance_text: monthly
        ? `${monthly.description}, R$ ${monthly.unit_price_cents / 100} por mês`
        : null,
      forum_city: b.city ?? '',
      forum_state: b.state ?? '',
      extra_clauses: null,
      proposal_number: p.number,
      total_cents: d.total_cents,
      payment_label: d.payment_label,
      installments: d.installments,
    },
    current_version: 0,
    versions: [],
    signed_pdf_sha256: null,
    signed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    created_at: now(),
    updated_at: now(),
  };
  store.contracts.unshift(c);
  return structuredClone(c);
}

export async function getContract(id: string): Promise<Contract> {
  if (isMock())
    return mockDelay(() => store.contracts.find((c) => c.id === id) ?? notFound('Contrato'));
  return apiFetch<Contract>(`/v1/contracts/${id}`);
}

const mockContract = (id: string) =>
  store.contracts.find((c) => c.id === id) ?? notFound('Contrato');

export type ContractPatch = Partial<Omit<ContractEditable, 'contractor' | 'client'>> & {
  contractor?: Partial<Party>;
  client?: Partial<Party>;
  /** Versão aberta na tela: o servidor recusa (409 STALE_WRITE) se outra aba salvou antes. */
  expected_updated_at?: string;
};
export async function updateContract(id: string, patch: ContractPatch): Promise<Contract> {
  if (!isMock()) return apiFetch<Contract>(`/v1/contracts/${id}`, { method: 'PATCH', body: patch });
  await mockDelay(null, 200);
  const c = mockContract(id);
  if (c.status !== 'DRAFT' && c.status !== 'ISSUED')
    return mockProblem(409, 'CONTRACT_LOCKED', 'Contrato bloqueado');
  c.fields = {
    ...c.fields,
    ...patch,
    contractor: { ...c.fields.contractor, ...patch.contractor },
    client: { ...c.fields.client, ...patch.client },
  };
  Object.assign(c, { status: 'DRAFT', updated_at: now() });
  return structuredClone(c);
}

export async function issueContract(id: string): Promise<Contract> {
  if (!isMock())
    return apiFetch<Contract>(`/v1/contracts/${id}/issue`, {
      method: 'POST',
      idempotencyKey: newId(),
    });
  await mockDelay(null, 300);
  const c = mockContract(id);
  if (c.status !== 'DRAFT') return mockProblem(409, 'CONTRACT_STATUS_INVALID', 'Já emitido');
  const f = c.fields;
  const missing = [
    !f.contractor.name && 'contratado',
    !f.client.name && 'cliente',
    !f.forum_city && 'foro (cidade)',
    !f.forum_state && 'foro (UF)',
  ].filter(Boolean);
  if (missing.length)
    return mockProblem(
      422,
      'CONTRACT_INCOMPLETE',
      'Contrato incompleto',
      `Preencha antes de emitir: ${missing.join(', ')}.`,
    );
  const version = c.current_version + 1;
  const hash = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  c.versions.push({ version, pdf_sha256: hash, issued_at: now(), issued_by_user_id: 'mock-user' });
  Object.assign(c, { status: 'ISSUED', current_version: version, updated_at: now() });
  return structuredClone(c);
}

export async function signContract(id: string, file: File | null): Promise<Contract> {
  if (!isMock()) {
    const form = new FormData();
    if (file) form.append('file', file);
    return apiFetch<Contract>(`/v1/contracts/${id}/sign`, { method: 'POST', body: form });
  }
  await mockDelay(null, 200);
  const c = mockContract(id);
  if (c.status !== 'ISSUED')
    return mockProblem(409, 'CONTRACT_STATUS_INVALID', 'Só contrato emitido');
  Object.assign(c, {
    status: 'SIGNED',
    signed_at: now(),
    signed_pdf_sha256: file ? 'mock' : null,
    updated_at: now(),
  });
  return structuredClone(c);
}

export async function cancelContract(id: string, reason: string): Promise<Contract> {
  if (!isMock())
    return apiFetch<Contract>(`/v1/contracts/${id}/cancel`, { method: 'POST', body: { reason } });
  await mockDelay(null, 200);
  const c = mockContract(id);
  if (c.status === 'CANCELLED') return mockProblem(409, 'CONTRACT_STATUS_INVALID', 'Já cancelado');
  Object.assign(c, {
    status: 'CANCELLED',
    cancelled_at: now(),
    cancel_reason: reason,
    updated_at: now(),
  });
  return structuredClone(c);
}

// --- Documentos (FR-CRM-006) ---

/** Teto do backend por tipo (documents.service.ts `list`, sem cursor): a lista pode estar cortada. */
export const DOCUMENTS_CAP_PER_KIND = 200;
export const documentsTruncated = (items: DocumentItem[]) =>
  (['proposal', 'contract'] as const).filter(
    (kind) => items.filter((i) => i.kind === kind).length >= DOCUMENTS_CAP_PER_KIND,
  );

export async function listDocuments(filters: DocumentFilters = {}): Promise<DocumentItem[]> {
  if (!isMock())
    return (
      await apiFetch<{ items: DocumentItem[] }>('/v1/documents', {
        query: { kind: filters.kind, status: filters.status, lead_id: filters.lead_id },
      })
    ).items;
  return mockDelay(() =>
    [
      ...store.proposals.map((p): DocumentItem => ({
        kind: 'proposal',
        id: p.id,
        number: p.number,
        title: p.title,
        status: p.status,
        client_name: p.details?.client.name ?? null,
        lead_id: p.lead_id,
        opportunity_id: p.opportunity_id,
        proposal_id: p.id,
        amount_cents: Math.round(p.amount * 100),
        version: null,
        has_signed_pdf: false,
        created_at: p.created_at,
        updated_at: p.updated_at,
      })),
      ...store.contracts.map((c): DocumentItem => ({
        kind: 'contract',
        id: c.id,
        number: c.number,
        title: `Contrato — ${c.fields.client.name}`,
        status: c.status,
        client_name: c.fields.client.name,
        lead_id: c.lead_id,
        opportunity_id: c.opportunity_id,
        proposal_id: c.proposal_id,
        amount_cents: c.fields.total_cents,
        version: c.current_version,
        has_signed_pdf: Boolean(c.signed_pdf_sha256),
        created_at: c.created_at,
        updated_at: c.updated_at,
      })),
    ]
      .filter(
        (i) =>
          (!filters.kind || i.kind === filters.kind) &&
          (!filters.status || i.status === filters.status) &&
          (!filters.lead_id || i.lead_id === filters.lead_id),
      )
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
  );
}

// --- PDFs ---

export const pdfPath = {
  proposal: (id: string) => `/v1/proposals/${id}/pdf`,
  contract: (id: string, version?: number) =>
    `/v1/contracts/${id}/pdf${version ? `?version=${version}` : ''}`,
  signed: (id: string) => `/v1/contracts/${id}/signed-pdf`,
};

/**
 * Baixa o PDF gerado pelo backend (cookie de sessão) e salva com o nome do documento.
 * No modo demonstração não existe backend para desenhar o PDF: avisa em vez de baixar algo falso.
 */
export async function downloadPdf(path: string, filename: string): Promise<void> {
  if (isMock())
    return mockProblem(
      501,
      'MOCK_NO_PDF',
      'PDF indisponível no modo demonstração',
      'O PDF é gerado pelo backend. Rode com NEXT_PUBLIC_DATA_SOURCE=api para baixar.',
    );
  const res = await fetch(new URL(path, API_URL), {
    credentials: 'include',
    headers: { Accept: 'application/pdf', 'X-Request-ID': newId() },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    throw new ApiError({
      type: 'about:blank',
      title: res.statusText || 'Erro ao baixar',
      status: res.status,
      code: String(body.code ?? `HTTP_${res.status}`),
      requestId: String(body.requestId ?? ''),
      detail: typeof body.detail === 'string' ? body.detail : undefined,
    });
  }
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
