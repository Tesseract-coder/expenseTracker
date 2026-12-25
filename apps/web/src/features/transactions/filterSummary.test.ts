import { describe, expect, it } from 'vitest';
import type { TxnFilters } from '@/app/queries';
import { filterSummary } from './filterSummary';

const names = {
  category: (id: string) => ({ inc: 'Income', inv: 'Investment' })[id] ?? 'Category',
  account: (id: string) => ({ hdfc: 'HDFC Bank Savings ••0500' })[id],
  tag: (id: string) => ({ t1: 'goa trip' })[id],
};

describe('filterSummary', () => {
  it.each<[TxnFilters, string | null]>([
    [{ categoryIds: 'inc', from: '2026-12-01', to: '2026-12-31' }, 'Income · December 2026'],
    [{ categoryIds: 'inv', from: '2026-04-01', to: '2027-03-31' }, 'Investment · FY 2026-27'],
    // Net savings: just the period.
    [{ from: '2026-12-01', to: '2026-12-31' }, 'December 2026'],
    [
      { categoryIds: 'inc', accountIds: 'hdfc', from: '2026-12-01', to: '2026-12-31' },
      'Income · HDFC Bank Savings ••0500 · December 2026',
    ],
    [{ accountIds: 'a,b' }, '2 accounts'],
    [{ categoryIds: 'inc,inv' }, '2 categories'],
    [{ tagIds: 't1' }, '#goa trip'],
    // Filters with their own visible chip aren't repeated.
    [{ direction: 'in', q: 'swiggy', uncategorized: 'true' }, null],
    [{}, null],
  ])('%j → %s', (filters, expected) => {
    expect(filterSummary(filters, names)).toBe(expected);
  });
});
