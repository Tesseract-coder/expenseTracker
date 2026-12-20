import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider } from '@/lib/preferences';
import { ImportPage } from './ImportPage';

const account = {
  id: 'a1',
  name: 'HDFC Savings',
  type: 'savings',
  bank: 'hdfc',
  last4: '1234',
  openingBalancePaise: 0,
  openingBalanceDate: '2026-01-01',
  color: '#16a34a',
  active: true,
  sortOrder: 0,
  balancePaise: 0,
  txnCount: 0,
  parserProfileId: null,
};

const cat = (id: string, name: string, parentId: string | null, type = 'income') => ({
  id,
  slug: id,
  parentId,
  name,
  type,
  systemKey: null,
  icon: null,
  color: null,
  archived: false,
  sortOrder: 0,
});
const categories = [cat('income', 'Income', null), cat('freelance', 'Freelance', 'income')];

// Made-up HDFC statement: account number, two transactions, a separator and a summary footer.
const statement = (accountNo: string) =>
  [
    'HDFC BANK Ltd.,,,,,,',
    `Account No :${accountNo},,,,,,`,
    'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
    '01/10/26,FT-A2AINT01 - 501000 - - 100000 - SAMPLE WORKS PVT LTD,0,01/10/26,,1500.00,11500.00',
    '02/10/26,UPI-CHAI POINT-CHAIWALA@PAYTM-PYTM0123456-427512345600-UPI,0,02/10/26,40.00,,11460.00',
    '********,****,****,****,****,****,****',
    'STATEMENT SUMMARY :-,,,,,,',
    'Opening Balance,Debits,Credits,Closing Bal,,,',
  ].join('\n');
// Ends in 1234, like the existing account a1.
const CSV = statement('50100000001234');

function previewRow(i: number, over: Record<string, unknown>) {
  return {
    index: i,
    status: 'new',
    match: null,
    transfer: null,
    proposal: null,
    valueDate: null,
    refNo: null,
    balancePaise: null,
    sourceRow: i + 2,
    ...over,
  };
}

const PREVIEW = {
  importId: 'i1',
  rows: [
    previewRow(0, {
      txnDate: '2026-10-01',
      narration: 'FT-A2AINT01 - 501000 - - 100000 - SAMPLE WORKS PVT LTD',
      amountPaise: 150000,
      direction: 'in',
      payee: 'Sample Works',
    }),
    previewRow(1, {
      txnDate: '2026-10-02',
      narration: 'UPI-CHAI POINT-CHAIWALA@PAYTM-PYTM0123456-427512345600-UPI',
      amountPaise: 4000,
      direction: 'out',
      payee: 'Chai Point',
    }),
  ],
  summary: { total: 2, new: 2, duplicate: 0, nearDuplicate: 0, transfers: 0 },
  reconciliation: null,
};

function renderPage(responses: Record<string, unknown> = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
      calls.push({ method, url, body });
      const key = `${method} ${url}`;
      if (key in responses) return Response.json(responses[key]);
      if (key === 'GET /api/accounts') return Response.json({ accounts: [account] });
      if (url === '/api/parser-profiles') return Response.json({ profiles: [] });
      if (url === '/api/categories') return Response.json({ categories });
      if (key === 'POST /api/accounts')
        return Response.json(
          { account: { ...account, ...(body as object), id: 'new1' } },
          { status: 201 },
        );
      if (key === 'POST /api/imports')
        return Response.json({ importId: 'i1', duplicateOf: null }, { status: 201 });
      if (key === 'POST /api/imports/i1/preview') return Response.json(PREVIEW);
      if (key === 'POST /api/imports/i1/commit')
        return Response.json({
          inserted: 2,
          skippedDuplicates: 0,
          transfersLinked: 0,
          categorized: 0,
          alertsConfirmed: 0,
        });
      return Response.json({}, { status: 404 });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <PreferencesProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ImportPage />
        </MemoryRouter>
      </QueryClientProvider>
    </PreferencesProvider>,
  );
  return calls;
}

/** jsdom's File has no arrayBuffer(); hand it the bytes the browser would read. */
function fileOf(content: string | Uint8Array, name: string): File {
  const bytes: Uint8Array<ArrayBuffer> =
    typeof content === 'string' ? new TextEncoder().encode(content) : content.slice();
  const file = new File([bytes], name);
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.slice().buffer,
  });
  return file;
}

async function chooseFile(file: File) {
  await screen.findByText('Choose statement file');
  fireEvent.change(document.getElementById('statement-file')!, { target: { files: [file] } });
}

afterEach(() => vi.unstubAllGlobals());

describe('ImportPage', () => {
  it('sends only file metadata, shows totals and skipped rows, and saves preview picks', async () => {
    const calls = renderPage();
    await chooseFile(fileOf(CSV, 'oct.csv'));

    expect(await screen.findByText('Total debit (1)')).toBeInTheDocument();
    expect(screen.getByText('Total credit (1)')).toBeInTheDocument();

    const upload = calls.find((c) => c.method === 'POST' && c.url === '/api/imports');
    // The account number on the statement matched the existing account: nothing was created.
    expect(calls.some((c) => c.url === '/api/accounts' && c.method === 'POST')).toBe(false);
    expect(upload?.body).toEqual({
      accountId: 'a1',
      fileName: 'oct.csv',
      fileSize: CSV.length,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    fireEvent.click(screen.getByText("Rows that aren't transactions (2) — skipped"));
    expect(screen.getByText('Total, balance or separator line')).toBeInTheDocument();
    expect(screen.getByText('Statement summary and everything after it')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Change category for row 2: Uncategorized' }),
    );
    const picker = await screen.findByRole('dialog');
    fireEvent.click(await within(picker).findByText('Freelance'));
    expect(
      await screen.findByRole('button', { name: 'Change category for row 2: Freelance' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Import 2 transactions' }));
    await waitFor(() =>
      expect(calls.find((c) => c.url === '/api/imports/i1/commit')?.body).toMatchObject({
        categoryOverrides: [{ index: 0, categoryId: 'freelance' }],
      }),
    );
  });

  it('adds the account from the statement when none matches', async () => {
    const calls = renderPage();
    await chooseFile(fileOf(statement('50100000005678'), 'nov.csv'));
    // One more round trip than usual (creating the account).
    expect(await screen.findByText('Total debit (1)', {}, { timeout: 3000 })).toBeInTheDocument();

    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/accounts')?.body).toEqual({
      name: 'HDFC Bank Savings ••5678',
      type: 'savings',
      bank: 'hdfc',
      last4: '5678',
      // Balance before the first row: 11,500.00 after a 1,500.00 credit.
      openingBalancePaise: 1_000_000,
      openingBalanceDate: '2026-10-01',
    });
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/imports')?.body).toMatchObject({
      accountId: 'new1',
    });
  });

  it('explains a password-protected Excel file instead of failing silently', async () => {
    renderPage();
    // An OLE container whose directory names the EncryptedPackage stream, like Office encryption.
    const name = [...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0]);
    const bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...name]);
    await chooseFile(fileOf(bytes, 'statement.xlsx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/password-protected/);
  });
});
