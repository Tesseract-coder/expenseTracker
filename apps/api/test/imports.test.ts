import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { importPreviewResponseSchema } from '@kharcha/shared';
import { getDb } from '../src/db/client';
import { users } from '../src/db/schema';
import { clearUserCache } from '../src/services/users';
import { createApp } from '../src/app';
import { runDailyJobs } from '../src/jobs/daily';
import { PREVIEW_CHUNK_CHARS } from '../src/services/imports';
import {
  categoryIdBySlug,
  devEnv,
  getJson,
  importRows,
  postJson,
  previewBody,
  upload,
} from './helpers';

const { hdfcSavings, hdfcCard, hdfcLegacy, idfcSavings } = env.TEST_FIXTURES;

async function account(name: string, extra: Record<string, unknown> = {}) {
  const res = await postJson('/api/accounts', {
    name,
    type: 'savings',
    openingBalanceDate: '2026-09-30',
    ...extra,
  });
  return res.body.account.id as string;
}

let hdfc: string;
beforeEach(async () => {
  hdfc = await account('HDFC Salary', {
    bank: 'hdfc',
    last4: '1234',
    openingBalancePaise: 5000000,
  });
});

describe('upload', () => {
  it('records the import from file metadata and stores no file', async () => {
    const res = await upload(hdfc, 'Statement Oct.xlsx', 'Date,Narration\n01/10/26,X\n');
    expect(res.status).toBe(201);
    const list = (await getJson('/api/imports')).body.imports;
    expect(list[0]).toMatchObject({
      id: res.body.importId,
      fileName: 'Statement Oct.xlsx',
      status: 'uploaded',
    });
    // There is no stored original to download.
    const file = await createApp().request(
      `http://localhost/api/imports/${res.body.importId}/file`,
      {},
      devEnv(),
    );
    expect(file.status).toBe(404);
  });

  it.each([
    ['unsupported type', 'statement.docx', 'x', 'unsupported_file'],
    ['empty file', 'statement.csv', '', 'empty_file'],
  ])('rejects %s', async (_n, name, content, code) => {
    const res = await upload(hdfc, name, content);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe(code);
  });

  it('rejects oversized files and malformed hashes', async () => {
    const base = { accountId: hdfc, fileName: 'a.xlsx', sha256: 'a'.repeat(64) };
    const big = await postJson('/api/imports', { ...base, fileSize: 6 * 1024 * 1024 });
    expect(big.status).toBe(413);
    const bad = await postJson('/api/imports', { ...base, fileSize: 10, sha256: 'not-a-hash' });
    expect(bad.status).toBe(400);
  });

  it('rejects unknown accounts', async () => {
    expect((await upload('nope')).status).toBe(404);
  });

  it('warns when the same file was already imported into the account', async () => {
    await importRows(hdfc, hdfcSavings, {}, 'same-bytes');
    const again = await upload(hdfc, 'statement.csv', 'same-bytes');
    expect(again.body.duplicateOf).toMatchObject({ fileName: 'statement.csv' });
  });
});

describe('preview + commit', () => {
  it('imports a statement, keeping genuinely repeated ₹20 payments', async () => {
    const { preview, commit, id } = await importRows(hdfc, hdfcSavings);
    const parsed = importPreviewResponseSchema.parse(preview);
    expect(parsed.summary).toMatchObject({ total: 8, new: 8, duplicate: 0, nearDuplicate: 0 });
    expect(commit).toMatchObject({ inserted: 8, skippedDuplicates: 0 });

    const txns = (await getJson(`/api/transactions?importId=${id}`)).body.transactions;
    expect(txns).toHaveLength(8);
    expect(txns.filter((t: any) => t.amountPaise === 2000)).toHaveLength(2);
    expect(txns.every((t: any) => t.source === 'import')).toBe(true);
    const ids = await categoryIdBySlug();
    // Phase 3: the keyword engine categorizes on import and records why.
    expect(txns.find((t: any) => t.amountPaise === 9500000)).toMatchObject({
      categoryId: ids.salary,
      categorizedBy: 'keyword',
      categorizationReason: 'keyword:salary',
    });

    const imp = (await getJson('/api/imports')).body.imports.find((i: any) => i.id === id);
    expect(imp).toMatchObject({
      status: 'committed',
      rowsParsed: 8,
      rowsNew: 8,
      statementFrom: '2026-10-01',
      statementTo: '2026-10-31',
    });
  });

  it('never creates duplicates when re-importing an overlapping statement', async () => {
    await importRows(hdfc, hdfcSavings);
    const overlap = [
      ...hdfcSavings.slice(2),
      {
        ...hdfcSavings[0],
        txnDate: '2026-11-01',
        narration: 'NEW NOVEMBER ROW',
        refNo: null,
        sourceRow: 99,
      },
    ];
    const { preview, commit } = await importRows(hdfc, overlap);
    expect(preview.summary).toMatchObject({ total: 7, new: 1, duplicate: 6 });
    expect(commit).toMatchObject({ inserted: 1, skippedDuplicates: 6 });
    const all = (await getJson('/api/transactions?limit=100')).body.transactions;
    expect(all).toHaveLength(9);
  });

  it('flags near-duplicates of manual entries and skips them unless included', async () => {
    const manual = (
      await postJson('/api/transactions', {
        accountId: hdfc,
        txnDate: '2026-10-02',
        amountPaise: 45050,
        direction: 'out',
        note: 'swiggy',
      })
    ).body.transaction;

    const up = await upload(hdfc, 'a.csv', 'a');
    const preview = (
      await postJson(`/api/imports/${up.body.importId}/preview`, previewBody(hdfcSavings))
    ).body;
    const near = preview.rows.find((r: any) => r.status === 'near_duplicate');
    expect(near).toMatchObject({
      amountPaise: 45050,
      match: { txnId: manual.id, reason: 'no_narration' },
    });

    const commit = (await postJson(`/api/imports/${up.body.importId}/commit`, {})).body;
    expect(commit.inserted).toBe(7);

    // Second statement copy, this time choosing to keep the near-duplicate.
    const up2 = await upload(hdfc, 'b.csv', 'b');
    const rows2 = [{ ...hdfcSavings[1], refNo: 'OTHER', narration: 'SWIGGY AGAIN', sourceRow: 1 }];
    const p2 = (await postJson(`/api/imports/${up2.body.importId}/preview`, previewBody(rows2)))
      .body;
    expect(p2.rows[0].status).toBe('near_duplicate');
    const c2 = (
      await postJson(`/api/imports/${up2.body.importId}/commit`, { includeNearDuplicates: [0] })
    ).body;
    expect(c2.inserted).toBe(1);
  });

  it('reconciles against the statement closing balance', async () => {
    const up = await upload(hdfc);
    const ok = await postJson(
      `/api/imports/${up.body.importId}/preview`,
      previewBody(hdfcSavings, { closingBalancePaise: 10485150 }),
    );
    expect(ok.body.reconciliation).toEqual({
      statementClosingPaise: 10485150,
      projectedBalancePaise: 10485150,
      matches: true,
    });

    const off = await postJson(
      `/api/imports/${up.body.importId}/preview`,
      previewBody(hdfcSavings, { closingBalancePaise: 1 }),
    );
    expect(off.body.reconciliation.matches).toBe(false);
  });

  it('refuses to commit twice or before preview', async () => {
    const up = await upload(hdfc);
    expect((await postJson(`/api/imports/${up.body.importId}/commit`, {})).body.error.code).toBe(
      'import_not_ready',
    );
    await postJson(`/api/imports/${up.body.importId}/preview`, previewBody(hdfcSavings));
    expect((await postJson(`/api/imports/${up.body.importId}/commit`, {})).status).toBe(200);
    expect((await postJson(`/api/imports/${up.body.importId}/commit`, {})).status).toBe(409);
    expect(
      (await postJson(`/api/imports/${up.body.importId}/preview`, previewBody(hdfcSavings))).body
        .error.code,
    ).toBe('import_not_editable');
  });

  it('validates preview payloads', async () => {
    const up = await upload(hdfc);
    const res = await postJson(`/api/imports/${up.body.importId}/preview`, previewBody([]));
    expect(res.body.error).toMatchObject({
      code: 'validation_error',
      message: 'No transactions found in this file',
    });
  });
});

describe('preview storage (D1)', () => {
  const chunks = async (importId: string) =>
    (
      await env.DB.prepare(
        'select chunk, length(data) as size from import_previews where import_id = ? order by chunk',
      )
        .bind(importId)
        .all<{ chunk: number; size: number }>()
    ).results;

  it('splits a large preview into chunks under the row limit, commits it, then deletes it', async () => {
    // 1,500 rows with long narrations ≈ 1.2 MB of preview JSON: more than one chunk.
    const rows = Array.from({ length: 1500 }, (_, i) => ({
      ...hdfcSavings[0],
      txnDate: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
      narration: `NEFT CR-SBIN0001234-PAYER NUMBER ${i} ${'LONG REMARK '.repeat(30)}`.slice(0, 500),
      refNo: `REF${i}`,
      sourceRow: i + 2,
    }));
    const up = await upload(hdfc, 'big.csv', 'big-file');
    const id = up.body.importId as string;
    expect((await postJson(`/api/imports/${id}/preview`, previewBody(rows))).status).toBe(200);
    const stored = await chunks(id);
    expect(stored.length).toBeGreaterThan(2); // header + ≥ 2 row chunks
    expect(Math.max(...stored.map((c) => c.size))).toBeLessThanOrEqual(PREVIEW_CHUNK_CHARS);

    // Re-previewing replaces, never appends.
    await postJson(`/api/imports/${id}/preview`, previewBody(rows.slice(0, 10)));
    expect(await chunks(id)).toHaveLength(2);

    const commit = await postJson(`/api/imports/${id}/commit`, {});
    expect(commit.body.inserted).toBe(10);
    expect(await chunks(id)).toEqual([]);
  });

  it('the daily job drops previews abandoned for over 7 days', async () => {
    const up = await upload(hdfc, 'old.csv', 'old');
    const fresh = await upload(hdfc, 'new.csv', 'new');
    await postJson(`/api/imports/${up.body.importId}/preview`, previewBody(hdfcSavings));
    await postJson(`/api/imports/${fresh.body.importId}/preview`, previewBody(hdfcSavings));
    await env.DB.prepare('update import_previews set created_at = ?1 where import_id = ?2')
      .bind(Date.now() - 8 * 24 * 60 * 60 * 1000, up.body.importId)
      .run();
    expect((await runDailyJobs(env)).prunedPreviews).toBe(2); // header + rows of the old one
    expect(await chunks(up.body.importId)).toEqual([]);
    expect(await chunks(fresh.body.importId)).toHaveLength(2);
  });

  it('refuses to commit when the preview is gone', async () => {
    const up = await upload(hdfc, 'gone.csv', 'gone');
    const id = up.body.importId as string;
    await postJson(`/api/imports/${id}/preview`, previewBody(hdfcSavings));
    await env.DB.prepare('delete from import_previews where import_id = ?').bind(id).run();
    const res = await postJson(`/api/imports/${id}/commit`, {});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('preview_missing');
    // The import is committable again once re-previewed.
    await postJson(`/api/imports/${id}/preview`, previewBody(hdfcSavings));
    expect((await postJson(`/api/imports/${id}/commit`, {})).status).toBe(200);
  });
});

describe('Excel statements (IDFC FIRST .xlsx, HDFC legacy .xls)', () => {
  const sum = (rows: any[], dir: 'in' | 'out') =>
    rows.filter((r) => r.direction === dir).reduce((acc, r) => acc + r.amountPaise, 0);

  it('imports every row, keeps identical rows, and a re-upload adds nothing', async () => {
    const idfc = await account('IDFC Savings', { bank: 'other', openingBalancePaise: 4825050 });
    const first = await importRows(idfc, idfcSavings, {}, 'idfc-file-bytes');
    expect(first.commit).toMatchObject({ inserted: idfcSavings.length, skippedDuplicates: 0 });
    const txns = (await getJson(`/api/transactions?importId=${first.id}&limit=100`)).body
      .transactions;
    expect(txns.filter((t: any) => t.amountPaise === 4000)).toHaveLength(2);
    expect(sum(txns, 'out')).toBe(sum(idfcSavings, 'out'));
    expect(sum(txns, 'in')).toBe(sum(idfcSavings, 'in'));

    // Same statement downloaded again (different bytes, same rows).
    const again = await importRows(idfc, idfcSavings, {}, 'idfc-file-bytes-redownloaded');
    expect(again.preview.summary).toMatchObject({ new: 0, duplicate: idfcSavings.length });
    expect(again.commit).toMatchObject({ inserted: 0, skippedDuplicates: idfcSavings.length });
    // Byte-identical file: also warned up front.
    expect(
      (await upload(idfc, 'statement.csv', 'idfc-file-bytes')).body.duplicateOf,
    ).not.toBeNull();
  });

  it('saves categories picked in the preview as manual and remembers them for the payee', async () => {
    const ids = await categoryIdBySlug();
    const up = await upload(hdfc, 'legacy.xls', 'legacy-bytes');
    const id = up.body.importId as string;
    const preview = (await postJson(`/api/imports/${id}/preview`, previewBody(hdfcLegacy))).body;
    const ft = preview.rows.find((r: any) => r.narration.includes('SAMPLE WORKS'));
    expect(ft.payee).toBe('Sample Works');
    const commit = await postJson(`/api/imports/${id}/commit`, {
      categoryOverrides: [{ index: ft.index, categoryId: ids.freelance }],
    });
    expect(commit.status).toBe(200);
    const picked = ids.freelance;
    const txns = (await getJson(`/api/transactions?importId=${id}&limit=100`)).body.transactions;
    expect(txns.find((t: any) => t.rawNarration.includes('SAMPLE WORKS'))).toMatchObject({
      categoryId: picked,
      categorizedBy: 'manual',
    });

    // Next statement: the same payee is categorized from the learned label.
    const next = await importRows(hdfc, [
      { ...hdfcLegacy[5], txnDate: '2026-11-07', sourceRow: 1, refNo: null },
    ]);
    const [row] = (await getJson(`/api/transactions?importId=${next.id}`)).body.transactions;
    expect(row).toMatchObject({ categoryId: picked, categorizedBy: 'learned' });
  });

  it('rejects unknown categories and leaves the import committable', async () => {
    const up = await upload(hdfc, 'legacy.xls', 'legacy-bytes-2');
    const id = up.body.importId as string;
    await postJson(`/api/imports/${id}/preview`, previewBody(hdfcLegacy));
    const bad = await postJson(`/api/imports/${id}/commit`, {
      categoryOverrides: [{ index: 0, categoryId: 'nope' }],
    });
    expect(bad.status).toBe(404);
    expect((await postJson(`/api/imports/${id}/commit`, {})).status).toBe(200);
  });
});

describe('transfer detection', () => {
  it('pairs a savings debit with an already-imported card payment and links both legs', async () => {
    const card = await account('HDFC Regalia', {
      type: 'credit_card',
      bank: 'hdfc',
      last4: '4321',
    });
    // Card statement first: "PAYMENT RECEIVED, THANK YOU" ₹18,500 on 2026-10-07.
    const cardRow = {
      ...hdfcCard.find((r: any) => r.amountPaise === 1850000),
      txnDate: '2026-10-07',
    };
    const first = await importRows(card, [cardRow]);
    const cardTxnId = (await getJson(`/api/transactions?importId=${first.id}`)).body.transactions[0]
      .id;

    const autopay = hdfcSavings.find((r: any) => r.amountPaise === 1850000);
    const up = await upload(hdfc);
    const preview = (
      await postJson(`/api/imports/${up.body.importId}/preview`, previewBody([autopay]))
    ).body;
    expect(preview.rows[0].transfer).toMatchObject({
      kind: 'cc_bill_payment',
      confidence: 'high',
      counterpartTxnId: cardTxnId,
      counterpartAccountId: card,
    });
    expect(preview.summary.transfers).toBe(1);

    const commit = (
      await postJson(`/api/imports/${up.body.importId}/commit`, { acceptTransfers: [0] })
    ).body;
    expect(commit.transfersLinked).toBe(1);

    const ids = await categoryIdBySlug();
    const debit = (await getJson(`/api/transactions?importId=${up.body.importId}`)).body
      .transactions[0];
    const credit = (await getJson(`/api/transactions/${cardTxnId}`)).body.transaction;
    expect(debit.categoryId).toBe(ids.cc_bill_payment);
    expect(credit.categoryId).toBe(ids.cc_bill_payment);
    expect(debit.transferGroupId).toBeTruthy();
    expect(credit.transferGroupId).toBe(debit.transferGroupId);
  });

  it('suggests a card-bill payment on a single leg when the card is not imported', async () => {
    await account('HDFC Regalia', { type: 'credit_card', last4: '4321' });
    const up = await upload(hdfc);
    const preview = (
      await postJson(`/api/imports/${up.body.importId}/preview`, previewBody(hdfcSavings))
    ).body;
    const autopay = preview.rows.find((r: any) => r.amountPaise === 1850000);
    expect(autopay.transfer).toMatchObject({ kind: 'cc_bill_payment', counterpartTxnId: null });

    // Not accepted → not linked as a transfer, but the keyword engine still files it as a card bill.
    await postJson(`/api/imports/${up.body.importId}/commit`, {});
    const ids = await categoryIdBySlug();
    const txn = (await getJson(`/api/transactions?importId=${up.body.importId}&q=AUTOPAY`)).body
      .transactions[0];
    expect(txn).toMatchObject({
      categoryId: ids.cc_bill_payment,
      categorizedBy: 'keyword',
      transferGroupId: null,
    });
  });

  it('pairs savings → savings self transfers', async () => {
    const kotak = await account('Kotak', { bank: 'kotak', last4: '5678' });
    await postJson('/api/transactions', {
      accountId: kotak,
      txnDate: '2026-10-15',
      amountPaise: 2000000,
      direction: 'in',
      note: 'from hdfc',
    });
    const imps = hdfcSavings.find((r: any) => r.amountPaise === 2000000);
    const up = await upload(hdfc);
    const preview = (
      await postJson(`/api/imports/${up.body.importId}/preview`, previewBody([imps]))
    ).body;
    expect(preview.rows[0].transfer).toMatchObject({
      kind: 'self_transfer',
      confidence: 'high',
      counterpartAccountId: kotak,
    });
  });
});

describe('revert', () => {
  it('deletes the imported transactions and un-links transfer counterparts', async () => {
    const card = await account('Card', { type: 'credit_card', last4: '4321' });
    const cardRow = {
      ...hdfcCard.find((r: any) => r.amountPaise === 1850000),
      txnDate: '2026-10-06',
    };
    const first = await importRows(card, [cardRow]);
    const cardTxn = (await getJson(`/api/transactions?importId=${first.id}`)).body.transactions[0];
    const second = await importRows(hdfc, hdfcSavings, { acceptTransfers: [4] });
    expect(second.commit.transfersLinked).toBe(1);

    const res = await postJson(`/api/imports/${second.id}/revert`, {});
    expect(res.body).toEqual({ deleted: 8 });
    expect((await getJson(`/api/transactions?importId=${second.id}`)).body.transactions).toEqual(
      [],
    );
    const ids = await categoryIdBySlug();
    expect((await getJson(`/api/transactions/${cardTxn.id}`)).body.transaction).toMatchObject({
      transferGroupId: null,
      categoryId: ids.uncategorized,
    });
    expect((await postJson(`/api/imports/${second.id}/revert`, {})).status).toBe(409);
  });
});

describe('parser profiles', () => {
  it('saves a mapping and remembers it on the account', async () => {
    const mapping = {
      headerRow: 1,
      dateCol: 0,
      valueDateCol: null,
      narrationCols: [1],
      refCol: null,
      balanceCol: 4,
      amount: { kind: 'debit_credit', debitCol: 2, creditCol: 3 },
      dateOrder: 'dmy',
    };
    const res = await postJson('/api/parser-profiles', {
      name: 'My co-op bank',
      mapping,
      accountId: hdfc,
    });
    expect(res.status).toBe(201);
    expect((await getJson(`/api/accounts/${hdfc}`)).body.account.parserProfileId).toBe(
      res.body.profile.id,
    );
    expect((await getJson('/api/parser-profiles')).body.profiles).toEqual([
      { id: res.body.profile.id, name: 'My co-op bank', mapping },
    ]);
  });
});

describe('isolation', () => {
  it("cannot preview, commit or download another user's import", async () => {
    const up = await upload(hdfc);
    // Hand the existing data to another user; the dev login is then provisioned as a fresh user.
    await getDb(env.DB).update(users).set({ email: 'someone@else.com' });
    clearUserCache();
    expect(
      (await postJson(`/api/imports/${up.body.importId}/preview`, previewBody(hdfcSavings))).status,
    ).toBe(404);
    expect((await postJson(`/api/imports/${up.body.importId}/commit`, {})).status).toBe(404);
    expect((await getJson('/api/imports')).body.imports).toEqual([]);
  });
});
