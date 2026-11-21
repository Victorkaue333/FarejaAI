import 'reflect-metadata';

import { describe, expect, it } from 'vitest';

import { CrmController } from '../crm/crm.module';
import { BrandBody, isStaleWrite } from './brand';
import { ProposalsController } from './documents.module';
import { ContractPatchBody } from './documents.service';

const idempotent = (fn: unknown) => Reflect.getMetadata('fareja:idempotent', fn as object) === true;

describe('escrita concorrente e repetição (documentos)', () => {
  it('expected_updated_at: ausente não confere; igual passa; diferente ou registro inesperado → conflito', () => {
    const at = new Date('2026-11-21T10:00:00.123Z');
    expect(isStaleWrite(at, undefined)).toBe(false);
    expect(isStaleWrite(at, '2026-11-21T10:00:00.123Z')).toBe(false);
    expect(isStaleWrite(at, '2026-11-21T07:00:00.123-03:00')).toBe(false); // mesmo instante, outro fuso
    expect(isStaleWrite(at, '2026-11-21T10:00:00.124Z')).toBe(true);
    expect(isStaleWrite(null, null)).toBe(false); // leu "sem marca" e continua sem
    expect(isStaleWrite(at, null)).toBe(true); // leu "sem marca", mas alguém criou
    expect(isStaleWrite(null, '2026-11-21T10:00:00.123Z')).toBe(true);
  });

  it('marca e contrato aceitam expected_updated_at (opcional)', () => {
    expect(BrandBody.parse({ trade_name: 'X', expected_updated_at: '2026-11-21T10:00:00.123Z' })).toMatchObject({
      expected_updated_at: '2026-11-21T10:00:00.123Z',
    });
    expect(BrandBody.parse({ trade_name: 'X' }).expected_updated_at).toBeUndefined();
    expect(ContractPatchBody.safeParse({ expected_updated_at: 'ontem' }).success).toBe(false);
    expect(ContractPatchBody.safeParse({ expected_updated_at: null }).success).toBe(true);
  });

  it('POST /v1/proposals e POST /v1/opportunities exigem Idempotency-Key', () => {
    expect(idempotent(ProposalsController.prototype.build)).toBe(true);
    expect(idempotent(CrmController.prototype.create)).toBe(true);
  });
});
