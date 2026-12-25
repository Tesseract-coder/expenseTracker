import type { TxnFilters } from '@/app/queries';
import { rangeLabel } from '@/lib/period';
import { splitIds } from './useTxnFilters';

export interface FilterNames {
  category: (id: string) => string;
  account: (id: string) => string | undefined;
  tag: (id: string) => string | undefined;
}

/**
 * The filters hidden behind the Filters sheet, in words ("Income · December 2026"), so a list
 * opened from Home says what it is. Direction, uncategorized, review and search have their own
 * visible controls, so they're left out.
 */
export function filterSummary(f: TxnFilters, names: FilterNames): string | null {
  const parts: string[] = [];
  const categories = splitIds(f.categoryIds);
  if (categories.length === 1) parts.push(names.category(categories[0] as string));
  else if (categories.length > 1) parts.push(`${categories.length} categories`);
  const tags = splitIds(f.tagIds);
  if (tags.length === 1) parts.push(`#${names.tag(tags[0] as string) ?? 'tag'}`);
  const accounts = splitIds(f.accountIds);
  if (accounts.length === 1) parts.push(names.account(accounts[0] as string) ?? '1 account');
  else if (accounts.length > 1) parts.push(`${accounts.length} accounts`);
  const range = rangeLabel(f.from, f.to);
  if (range) parts.push(range);
  return parts.length ? parts.join(' · ') : null;
}
