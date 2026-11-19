import { z } from 'zod';
import { parseWire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import {
  LEAD_IMPORT_FIELDS,
  type LeadImportMapping,
  type LeadImportPreview,
  type LeadImportReport,
} from '@/lib/api/contracts';
import { mockProblem } from '@/lib/api/mock';
import { isMock } from '@/lib/env';

/** Arquivo escolhido/solto (vai em bytes: o backend detecta UTF-8 ou Windows-1252) ou texto colado. */
export type CsvSource = { file: File } | { text: string };

const column = z.number().int().min(0).nullable().optional();
const mappingWire = z.object(Object.fromEntries(LEAD_IMPORT_FIELDS.map((f) => [f, column])));
const previewWire = z.object({
  encoding: z.enum(['utf-8', 'windows-1252']),
  delimiter: z.enum([',', ';', 'tab']),
  has_header: z.boolean(),
  columns: z.array(z.object({ index: z.number(), name: z.string() })),
  sample_rows: z.array(z.object({ line: z.number(), cells: z.array(z.string()) })),
  total_rows: z.number(),
  suggested_mapping: mappingWire,
});
const reportWire = z.object({
  import_id: z.string(),
  replayed: z.boolean(),
  total_rows: z.number(),
  counts: z.object({
    created: z.number(),
    duplicates: z.number(),
    review: z.number(),
    suppressed: z.number(),
    invalid: z.number(),
  }),
  rows: z.array(
    z.object({
      line: z.number(),
      outcome: z.enum(['duplicate', 'review', 'suppressed', 'invalid']),
      reason: z.string(),
      existing_lead_id: z.string().nullish(),
      first_line: z.number().optional(),
    }),
  ),
});

function form(source: CsvSource, fields: Record<string, string> = {}) {
  const body = new FormData();
  if ('file' in source) body.append('file', source.file);
  else body.append('text', source.text);
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  return body;
}

// O parse do CSV é do backend; o mock não tem um equivalente honesto.
const mockUnavailable = () =>
  mockProblem(
    501,
    'NOT_AVAILABLE_IN_MOCK',
    'Importação de CSV indisponível nos dados fictícios',
    'Conecte o backend (NEXT_PUBLIC_DATA_SOURCE=api) para importar planilhas.',
  );

/** POST /v1/leads/imports/preview (FR-LEAD-006): colunas, amostra e mapeamento sugerido; nada é gravado. */
export async function previewLeadImport(source: CsvSource): Promise<LeadImportPreview> {
  if (isMock()) return mockUnavailable();
  const raw = await apiFetch<unknown>('/v1/leads/imports/preview', {
    method: 'POST',
    body: form(source),
  });
  return parseWire(previewWire, raw, 'A prévia do CSV') as LeadImportPreview;
}

/** POST /v1/leads/imports (FR-LEAD-006). Lead entra NEW, sem permissão de contato. */
export async function importLeads(
  source: CsvSource,
  mapping: LeadImportMapping,
  defaultSegment: string,
  idempotencyKey: string,
): Promise<LeadImportReport> {
  if (isMock()) return mockUnavailable();
  const fields: Record<string, string> = { mapping: JSON.stringify(mapping) };
  if (defaultSegment.trim()) fields.default_segment = defaultSegment.trim();
  const raw = await apiFetch<unknown>('/v1/leads/imports', {
    method: 'POST',
    body: form(source, fields),
    idempotencyKey,
  });
  return parseWire(reportWire, raw, 'O relatório da importação');
}
