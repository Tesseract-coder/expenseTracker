import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readSpreadsheet } from '../spreadsheet';
import { parseGrid, type ParsedRow } from './mapping';
import { detectProfile } from './profiles';
import {
  describeStatementAccount,
  matchStatementAccount,
  openingBalanceBefore,
  statementLast4,
  uniqueAccountName,
} from './statementAccount';

const fixture = (p: string) => {
  const buf = readFileSync(fileURLToPath(new URL(`../../../../fixtures/${p}`, import.meta.url)));
  return readSpreadsheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), p);
};

describe('statementLast4', () => {
  it.each([
    [['ACCOUNT NUMBER', '10000000001'], '0001'],
    [['Nomination : Registered', 'Account No :50100012345678   VRM POTENTIAL'], '5678'],
    [['Card No: 4375 XXXX XXXX 1234'], '1234'],
    [['A/C No. 000123456789'], '6789'],
    [['Acct Number - XXXXXXXX4321'], '4321'],
    [['CUSTOMER ID', '1000000001'], null],
    [['ACCOUNT OPENING DATE', '2020-01-01'], null],
    [['Account No :', ''], null],
    [['Card No: 4375 XXXX XXXX XXXX'], null],
  ])('%j → %s', (row, last4) => {
    expect(statementLast4([row, ['Date', 'Narration']], 1)).toBe(last4);
  });

  it('only looks above the header', () => {
    expect(statementLast4([['Date'], ['Account No 12345678']], 1)).toBeNull();
  });
});

const row = (over: Partial<ParsedRow>): ParsedRow => ({
  txnDate: '2026-10-01',
  valueDate: null,
  narration: 'X',
  refNo: null,
  amountPaise: 1000,
  direction: 'out',
  balancePaise: 9000,
  sourceRow: 1,
  ...over,
});

describe('openingBalanceBefore', () => {
  it.each([
    ['oldest-first debit', [row({}), row({ txnDate: '2026-10-02' })], 10_000],
    [
      'newest-first credit',
      [row({ txnDate: '2026-10-05' }), row({ direction: 'in', balancePaise: 5000 })],
      4000,
    ],
    ['no balance column', [row({ balancePaise: null })], null],
    ['no rows', [], null],
  ])('%s', (_, rows, expected) => expect(openingBalanceBefore(rows)).toBe(expected));
});

describe('describeStatementAccount', () => {
  it.each([
    {
      file: 'idfc/savings.xlsx',
      expected: {
        name: 'IDFC FIRST Savings ••0001',
        type: 'savings',
        bank: 'other',
        last4: '0001',
        openingBalancePaise: 4_825_050,
        openingBalanceDate: '2026-10-01',
      },
    },
    {
      file: 'hdfc/savings-legacy.xls',
      expected: {
        name: 'HDFC Bank Savings ••5678',
        type: 'savings',
        bank: 'hdfc',
        last4: '5678',
        openingBalancePaise: 2_000_000,
        openingBalanceDate: '2026-10-01',
      },
    },
    {
      file: 'hdfc/credit-card.csv',
      expected: { type: 'credit_card', bank: 'hdfc', openingBalancePaise: 0 },
    },
  ])('$file', ({ file, expected }) => {
    const grid = fixture(file);
    const m = detectProfile(grid)!;
    const { rows } = parseGrid(grid, m.mapping);
    expect(describeStatementAccount(grid, m.mapping.headerRow, m.profile, rows)).toMatchObject(
      expected,
    );
  });

  it('reads "current" from the preamble and falls back to a generic name', () => {
    const grid = [['Account Type : Current Account'], ['Date', 'Narration']];
    expect(describeStatementAccount(grid, 1, null, [])).toEqual({
      name: 'Bank Current',
      type: 'current',
      bank: null,
      last4: null,
      openingBalancePaise: 0,
      openingBalanceDate: null,
    });
  });
});

describe('matchStatementAccount', () => {
  const acc = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    type: 'savings' as const,
    bank: 'hdfc' as const,
    last4: null as string | null,
    active: true,
    ...over,
  });
  const stmt = (over: Record<string, unknown> = {}) => ({
    name: 'HDFC Bank Savings ••5678',
    type: 'savings' as const,
    bank: 'hdfc' as const,
    last4: '5678' as string | null,
    openingBalancePaise: 0,
    openingBalanceDate: '2026-10-01',
    ...over,
  });

  it.each([
    ['same last 4', [acc('a', { last4: '5678' })], stmt(), 'a'],
    [
      'same last 4, current vs savings',
      [acc('a', { last4: '5678', type: 'current' })],
      stmt(),
      'a',
    ],
    [
      'prefers the same bank among equal last 4',
      [acc('a', { last4: '5678', bank: 'icici' }), acc('b', { last4: '5678' })],
      stmt(),
      'b',
    ],
    ['the one unnumbered account of that bank', [acc('a')], stmt(), 'a'],
    ['two unnumbered accounts: ambiguous', [acc('a'), acc('b')], stmt(), null],
    ['other last 4', [acc('a', { last4: '1111' })], stmt(), null],
    [
      'a card never matches a savings statement',
      [acc('a', { last4: '5678', type: 'credit_card' })],
      stmt(),
      null,
    ],
    ['archived accounts are ignored', [acc('a', { last4: '5678', active: false })], stmt(), null],
    ["bank 'other' needs the last 4", [acc('a', { bank: 'other' })], stmt({ bank: 'other' }), null],
    ['no number, no bank', [acc('a')], stmt({ last4: null, bank: null }), null],
  ])('%s', (_, accounts, s, id) => {
    expect(matchStatementAccount(accounts, s)?.id ?? null).toBe(id);
  });
});

describe('uniqueAccountName', () => {
  it.each([
    ['HDFC', [], 'HDFC'],
    ['HDFC', ['hdfc'], 'HDFC (2)'],
    ['HDFC', ['HDFC', 'HDFC (2)'], 'HDFC (3)'],
  ])('%s with %j → %s', (name, taken, expected) =>
    expect(uniqueAccountName(name, taken)).toBe(expected),
  );
});
