import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fetchAll, fetchAllPages, isTruncated, markTruncated } from './adapters';

const client = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('./client', async (orig) => ({ ...(await orig<typeof import('./client')>()), ...client }));

const item = z.object({ id: z.string() });
/** Páginas de 1 item; `total` páginas no servidor. */
const serve = (total: number) =>
  client.apiFetch.mockImplementation((_path: string, opts?: { query?: { cursor?: string } }) => {
    const n = Number(opts?.query?.cursor ?? 0);
    return Promise.resolve({
      items: [{ id: `i${n}` }],
      next_cursor: n + 1 < total ? String(n + 1) : null,
    });
  });

beforeEach(() => client.apiFetch.mockReset());

describe('fetchAllPages (listas cortadas não somem caladas)', () => {
  it('duas páginas: segue o cursor e não está cortada', async () => {
    serve(2);
    expect(await fetchAllPages('/v1/x', item, 'x')).toEqual({
      items: [{ id: 'i0' }, { id: 'i1' }],
      truncated: false,
    });
  });

  it('exatamente 20 páginas cabem; 21 param no teto e marcam truncated', async () => {
    serve(20);
    expect((await fetchAllPages('/v1/x', item, 'x')).truncated).toBe(false);
    serve(21);
    const cut = await fetchAllPages('/v1/x', item, 'x');
    expect(cut.items).toHaveLength(20);
    expect(cut.truncated).toBe(true);
    // fetchAll continua devolvendo só o array, como antes.
    expect(await fetchAll('/v1/x', item, 'x')).toHaveLength(20);
  });

  it('markTruncated marca só quando true; isTruncated lê arrays e Maps', () => {
    expect(isTruncated(markTruncated([1], false))).toBe(false);
    expect(Object.keys(markTruncated([1], false))).toEqual(['0']);
    expect(isTruncated(markTruncated([1], true))).toBe(true);
    expect(isTruncated(markTruncated(new Map(), true))).toBe(true);
    expect(isTruncated(undefined)).toBe(false);
  });
});
