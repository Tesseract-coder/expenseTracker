/**
 * Which account a statement belongs to, read from the statement itself, so an import needs no
 * account set up beforehand. Pure; runs in the browser on the parsed grid.
 */
import type { IsoDate } from '../dates/dates';
import type { AccountType, Bank } from '../schemas/enums';
import type { Grid, ParsedRow } from './mapping';
import type { BankProfile } from './profiles';

/** "ACCOUNT NUMBER 10064827704", "Account No :50100012345678", "Card No: 4375 XXXX XXXX 1234". */
const ACCOUNT_NO =
  /(?:^|[^a-z])(?:a\/c|acc?t|account|card)\.?\s*(?:no|number|num)\b\.?\s*[:\-.]?\s*([0-9xX*][0-9xX* -]{4,}\d)/i;
const CURRENT_ACCOUNT = /account\s*type\W*current|current\s*(?:a\/c|account)/i;

const rowText = (row: string[]) =>
  row
    .map((c) => String(c ?? '').trim())
    .filter(Boolean)
    .join(' ');

/** Last four digits of the account/card number printed above the header, if any. */
export function statementLast4(grid: Grid, headerRow: number): string | null {
  for (const row of grid.slice(0, Math.max(0, headerRow))) {
    const m = ACCOUNT_NO.exec(rowText(row));
    const last4 = m?.[1]?.replace(/[^0-9xX*]/g, '').slice(-4);
    if (last4 && /^\d{4}$/.test(last4)) return last4;
  }
  return null;
}

/**
 * Balance before the oldest transaction: its running balance with its own amount taken back out.
 * Statements are oldest-first or newest-first; the file order tells which end is oldest.
 */
export function openingBalanceBefore(rows: readonly ParsedRow[]): number | null {
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) return null;
  const oldest = first.txnDate <= last.txnDate ? first : last;
  if (oldest.balancePaise === null) return null;
  return (
    oldest.balancePaise + (oldest.direction === 'out' ? oldest.amountPaise : -oldest.amountPaise)
  );
}

export interface StatementAccount {
  name: string;
  type: Extract<AccountType, 'savings' | 'current' | 'credit_card'>;
  bank: Bank | null;
  last4: string | null;
  openingBalancePaise: number;
  /** The oldest transaction's date: balances count transactions on/after it. */
  openingBalanceDate: IsoDate | null;
}

const TYPE_WORD = { savings: 'Savings', current: 'Current', credit_card: 'Card' } as const;

/** The account a statement describes, for matching or creating one. */
export function describeStatementAccount(
  grid: Grid,
  headerRow: number,
  profile: Pick<BankProfile, 'bank' | 'accountType' | 'label'> | null,
  rows: readonly ParsedRow[],
): StatementAccount {
  const preamble = grid.slice(0, Math.max(0, headerRow)).map(rowText).join('\n');
  const type: StatementAccount['type'] =
    profile?.accountType === 'credit_card'
      ? 'credit_card'
      : CURRENT_ACCOUNT.test(preamble)
        ? 'current'
        : 'savings';
  const last4 = statementLast4(grid, headerRow);
  const bankName = profile ? (profile.label.split(' — ')[0] ?? profile.label) : 'Bank';
  const dates = rows.map((r) => r.txnDate).sort();
  return {
    name: `${bankName} ${TYPE_WORD[type]}${last4 ? ` ••${last4}` : ''}`,
    type,
    bank: profile?.bank ?? null,
    last4,
    // A card statement's running balance (if any) is the amount owed; start cards at zero.
    openingBalancePaise: type === 'credit_card' ? 0 : (openingBalanceBefore(rows) ?? 0),
    openingBalanceDate: dates[0] ?? null,
  };
}

interface AccountLike {
  id: string;
  type: AccountType;
  bank: Bank | null;
  last4: string | null;
  active: boolean;
}

const family = (t: AccountType) =>
  t === 'credit_card' ? 'card' : t === 'savings' || t === 'current' ? 'bank' : t;

/**
 * An existing account for this statement: same last 4 digits (and bank, when several share them);
 * otherwise the only account of that bank and kind that has no last 4 digits yet (made by hand).
 * Null means "create one".
 */
export function matchStatementAccount<T extends AccountLike>(
  accounts: readonly T[],
  s: StatementAccount,
): T | null {
  const pool = accounts.filter((a) => a.active && family(a.type) === family(s.type));
  if (s.last4) {
    const same = pool.filter((a) => a.last4 === s.last4);
    if (same.length > 0) return same.find((a) => a.bank === s.bank) ?? (same[0] as T);
  }
  if (s.bank && s.bank !== 'other') {
    const unnumbered = pool.filter((a) => a.bank === s.bank && a.last4 === null);
    if (unnumbered.length === 1) return unnumbered[0] as T;
  }
  return null;
}

/** `name`, or `name (2)`, `name (3)`… so a new account never collides with an existing one. */
export function uniqueAccountName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
