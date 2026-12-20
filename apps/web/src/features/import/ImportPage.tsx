import { AlertTriangle, ArrowLeftRight, CheckCircle2, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  type AccountDto,
  type ColumnMapping,
  type Grid,
  type ImportPreviewResponse,
  MAX_IMPORT_ROWS,
  PdfReadError,
  type BankProfile,
  describeStatementAccount,
  matchStatementAccount,
  uniqueAccountName,
  ROW_SKIP_REASON_LABEL,
  type SkippedRow,
  detectProfile,
  formatINR,
  guessGenericMapping,
  parseGrid,
  toIstDate,
} from '@kharcha/shared';
import {
  useAccounts,
  useCommitImport,
  useParserProfiles,
  usePreviewImport,
  useSaveAccount,
  useSaveParserProfile,
  useUploadStatement,
} from '@/app/queries';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { CategoryPicker } from '@/features/categories/CategoryPicker';
import { cn } from '@/lib/utils';
import { MappingWizard } from './MappingWizard';
import { PdfPasswordStep } from './PdfPasswordStep';
import { CheckRow, KIND_LABEL, PreviewLine, Section, Stat } from './PreviewParts';
import { readStatementFile } from './readStatement';

type Step =
  | { kind: 'select' }
  | { kind: 'password'; file: File; error?: string }
  | {
      kind: 'wizard';
      file: File;
      grid: Grid;
      initial: ColumnMapping | null;
      importId: string | null;
      /** The statement's account, or null when it will be created from the statement. */
      account: AccountDto | null;
      note?: string;
    }
  | {
      kind: 'preview';
      file: File;
      grid: Grid;
      account: AccountDto;
      mapping: ColumnMapping;
      importId: string;
      profileLabel: string;
      preview: ImportPreviewResponse;
      parseErrors: { sourceRow: number; message: string }[];
      /** Non-transaction rows (totals, separators, footer), with reasons; device-only. */
      skippedRows: SkippedRow[];
      duplicateOf: { fileName: string | null; committedAt: number | null } | null;
    }
  | {
      kind: 'done';
      importId: string;
      inserted: number;
      skipped: number;
      transfers: number;
      categorized: number;
    };

/** Account picker value meaning "find or create the account from the statement". */
const AUTO = '';

export function ImportPage() {
  const accounts = useAccounts();
  const profiles = useParserProfiles();
  const upload = useUploadStatement();
  const previewM = usePreviewImport();
  const saveProfile = useSaveParserProfile();
  const saveAccount = useSaveAccount();
  const [step, setStep] = useState<Step>({ kind: 'select' });
  const [accountId, setAccountId] = useState(AUTO);
  const [busy, setBusy] = useState<string | null>(null);
  /** Why the last file couldn't be read (password-protected, damaged…), shown under the picker. */
  const [readError, setReadError] = useState<string | null>(null);

  const active = (accounts.data ?? []).filter((a) => a.active && a.type !== 'cash');
  /** Explicitly chosen account; undefined = detect from the statement. */
  const chosen: AccountDto | undefined = active.find((a) => a.id === accountId);

  /**
   * The statement's account: the given one, else a new one named and opened from the statement
   * itself (bank, last 4 digits, balance before its first transaction).
   */
  async function ensureAccount(
    grid: Grid,
    mapping: ColumnMapping,
    profile: Pick<BankProfile, 'bank' | 'accountType' | 'label'> | null,
    existing: AccountDto | null,
  ): Promise<AccountDto> {
    if (existing) return existing;
    const { rows } = parseGrid(grid, mapping);
    const s = describeStatementAccount(grid, mapping.headerRow, profile, rows);
    const all = (await accounts.refetch()).data ?? [];
    const again = matchStatementAccount(
      all.filter((a) => a.type !== 'cash'),
      s,
    );
    if (again) return again;
    const { account } = await saveAccount.mutateAsync({
      body: {
        name: uniqueAccountName(
          s.name,
          all.map((a) => a.name),
        ),
        type: s.type,
        bank: s.bank,
        last4: s.last4,
        openingBalancePaise: s.openingBalancePaise,
        openingBalanceDate: s.openingBalanceDate ?? toIstDate(),
      },
    });
    toast.success(`Added account “${account.name}” from the statement`);
    return account;
  }

  async function runPreview(
    file: File,
    grid: Grid,
    mapping: ColumnMapping,
    profileId: string,
    label: string,
    existingImportId: string | null,
    target: AccountDto | null,
    profile: Pick<BankProfile, 'bank' | 'accountType' | 'label'> | null,
  ) {
    const parsed = parseGrid(grid, mapping);
    if (parsed.rows.length === 0) {
      setStep({
        kind: 'wizard',
        file,
        grid,
        initial: mapping,
        importId: existingImportId,
        account: target,
        note: 'No transactions were found with these columns. Adjust the mapping.',
      });
      return;
    }
    if (parsed.rows.length > MAX_IMPORT_ROWS) {
      toast.error(
        `This file has ${parsed.rows.length} transactions; split it into files of up to ${MAX_IMPORT_ROWS}.`,
      );
      return;
    }
    setBusy('Checking for duplicates and transfers…');
    try {
      const account = await ensureAccount(grid, mapping, profile, target);
      let importId = existingImportId;
      let duplicateOf: { fileName: string | null; committedAt: number | null } | null = null;
      if (!importId) {
        const up = await upload.mutateAsync({ accountId: account.id, file });
        importId = up.importId;
        duplicateOf = up.duplicateOf;
      }
      const preview = await previewM.mutateAsync({
        importId,
        body: {
          profileId,
          rows: parsed.rows,
          statementFrom: parsed.from,
          statementTo: parsed.to,
          closingBalancePaise: parsed.closingBalancePaise,
          parseErrors: parsed.errors.length,
        },
      });
      setStep({
        kind: 'preview',
        file,
        grid,
        account,
        mapping,
        importId,
        profileLabel: label,
        preview,
        parseErrors: parsed.errors,
        skippedRows: parsed.skippedRows,
        duplicateOf,
      });
    } finally {
      setBusy(null);
    }
  }

  async function onFile(file: File, password?: string) {
    setReadError(null);
    setBusy('Reading statement…');
    try {
      // Use fresh account + saved-profile data: a mapping saved moments ago (or a page that is still
      // loading) must not fall back to detection/the wizard.
      const [grid, accountsNow, profilesNow] = await Promise.all([
        readStatementFile(file, password),
        accounts.refetch(),
        profiles.refetch(),
      ]);
      const list = (accountsNow.data ?? []).filter((a) => a.active && a.type !== 'cash');
      let target: AccountDto | null = chosen
        ? (list.find((a) => a.id === chosen.id) ?? chosen)
        : null;
      let detected = detectProfile(
        grid,
        target ? { bank: target.bank, accountType: target.type } : {},
      );
      if (!target) {
        // Which account is this? Read it from the statement (account number above the header).
        const headerRow =
          detected?.mapping.headerRow ??
          guessGenericMapping(grid)?.mapping.headerRow ??
          Math.min(grid.length, 60);
        const rows = detected ? parseGrid(grid, detected.mapping).rows : [];
        target = matchStatementAccount(
          list,
          describeStatementAccount(grid, headerRow, detected?.profile ?? null, rows),
        );
        if (target) detected = detectProfile(grid, { bank: target.bank, accountType: target.type });
      }
      const saved = target?.parserProfileId
        ? (profilesNow.data ?? profiles.data)?.find((p) => p.id === target.parserProfileId)
        : undefined;
      if (saved) {
        const r = parseGrid(grid, saved.mapping);
        if (r.rows.length > 0 && r.errors.length === 0)
          return await runPreview(
            file,
            grid,
            saved.mapping,
            saved.id,
            saved.name,
            null,
            target,
            null,
          );
      }
      if (detected)
        return await runPreview(
          file,
          grid,
          detected.mapping,
          detected.profile.id,
          detected.profile.label,
          null,
          target,
          detected.profile,
        );
      setStep({
        kind: 'wizard',
        file,
        grid,
        initial: guessGenericMapping(grid)?.mapping ?? null,
        importId: null,
        account: target,
        note: "We didn't recognise this format. Map the columns once and we'll remember it.",
      });
    } catch (err) {
      if (
        err instanceof PdfReadError &&
        (err.reason === 'password_needed' || err.reason === 'password_incorrect')
      ) {
        setStep({
          kind: 'password',
          file,
          ...(err.reason === 'password_incorrect' ? { error: err.message } : {}),
        });
      } else if (err instanceof Error && err.name === 'SpreadsheetReadError') {
        setReadError(err.message);
      } else toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  if (accounts.isPending) return null;

  if (busy) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col items-center gap-3 py-20 text-sm text-muted-foreground"
      >
        <span
          className="size-8 animate-spin rounded-full border-4 border-muted border-t-primary"
          aria-hidden
        />
        {busy}
      </div>
    );
  }

  if (step.kind === 'password') {
    return (
      <PdfPasswordStep
        key={step.error ?? 'first'}
        fileName={step.file.name}
        error={step.error}
        onCancel={() => setStep({ kind: 'select' })}
        onSubmit={(pw) => void onFile(step.file, pw)}
      />
    );
  }

  if (step.kind === 'wizard') {
    return (
      <div className="flex flex-col gap-3">
        {step.note && (
          <p role="alert" className="rounded-lg bg-accent p-3 text-sm text-accent-foreground">
            {step.note}
          </p>
        )}
        <MappingWizard
          grid={step.grid}
          initial={step.initial}
          defaultProfileName={`${step.account?.name ?? 'Bank'} statement`}
          onCancel={() => setStep({ kind: 'select' })}
          onConfirm={async ({ mapping, remember }) => {
            try {
              let profileId = 'custom';
              let label = 'Custom columns';
              let account = step.account;
              if (remember) {
                // A remembered mapping belongs to an account, so make sure it exists first.
                account = await ensureAccount(step.grid, mapping, null, account);
                const { profile } = await saveProfile.mutateAsync({
                  name: remember.name,
                  mapping,
                  accountId: account.id,
                });
                profileId = profile.id;
                label = profile.name;
              }
              await runPreview(
                step.file,
                step.grid,
                mapping,
                profileId,
                label,
                step.importId,
                account,
                null,
              );
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        />
      </div>
    );
  }

  if (step.kind === 'preview') {
    return (
      <PreviewStep
        step={step}
        onAdjust={() =>
          setStep({
            kind: 'wizard',
            file: step.file,
            grid: step.grid,
            initial: step.mapping,
            importId: step.importId,
            account: step.account,
          })
        }
        onDone={(r) => setStep({ kind: 'done', importId: step.importId, ...r })}
      />
    );
  }

  if (step.kind === 'done') {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <CheckCircle2 aria-hidden className="size-12 text-income" />
        <h2 className="text-lg font-semibold">
          Imported {step.inserted} transaction{step.inserted === 1 ? '' : 's'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {step.skipped > 0 && `${step.skipped} already in Kharcha were skipped. `}
          {step.transfers > 0 && `${step.transfers} marked as transfers. `}
          {step.categorized > 0 && `${step.categorized} categorized automatically.`}
        </p>
        {step.inserted - step.transfers - step.categorized > 0 && (
          <Link to="/inbox" className="min-h-11 text-sm font-medium text-primary">
            Label the remaining {step.inserted - step.transfers - step.categorized} →
          </Link>
        )}
        <div className="grid w-full grid-cols-2 gap-2">
          <Button variant="outline" onClick={() => setStep({ kind: 'select' })}>
            Import another
          </Button>
          <Link
            to={`/transactions?importId=${step.importId}`}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            View transactions
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Download a statement (CSV, XLS, XLSX or PDF) from net banking and import it. The account is
        found from the account number on the statement, or added for you. Duplicates are skipped
        automatically.
      </p>
      <Field label="Account" htmlFor="import-account">
        <Select
          id="import-account"
          value={chosen?.id ?? AUTO}
          onChange={(e) => setAccountId(e.target.value)}
        >
          <option value={AUTO}>Detect from the statement</option>
          {active.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      <label
        htmlFor="statement-file"
        className="flex min-h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border p-6 text-center hover:bg-muted"
      >
        <Upload aria-hidden className="size-8 text-primary" />
        <span className="text-sm font-medium">Choose statement file</span>
        <span className="text-xs text-muted-foreground">
          HDFC, ICICI, SBI, Axis, Kotak, IDFC FIRST recognised automatically · read on this device,
          never uploaded · PDFs can be password-protected · up to 5 MB
        </span>
      </label>
      {readError && (
        <p
          role="alert"
          className="flex gap-2 rounded-lg border border-expense/40 p-3 text-sm text-foreground"
        >
          <AlertTriangle aria-hidden className="size-5 shrink-0 text-expense" />
          {readError}
        </p>
      )}
      <input
        id="statement-file"
        type="file"
        accept=".csv,.txt,.xls,.xlsx,.pdf,text/csv,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void onFile(f);
        }}
      />
      <div className="grid grid-cols-2 gap-2">
        <Link
          to="/import/sms"
          className="inline-flex min-h-11 items-center justify-center text-sm text-primary"
        >
          Paste bank SMS instead
        </Link>
        <Link
          to="/more/imports"
          className="inline-flex min-h-11 items-center justify-center text-sm text-primary"
        >
          Import history
        </Link>
      </div>
    </div>
  );
}

function PreviewStep({
  step,
  onAdjust,
  onDone,
}: {
  step: Extract<Step, { kind: 'preview' }>;
  onAdjust: () => void;
  onDone: (r: {
    inserted: number;
    skipped: number;
    transfers: number;
    categorized: number;
  }) => void;
}) {
  const commit = useCommitImport();
  const { preview } = step;
  const transfers = preview.rows.filter((r) => r.transfer && r.status !== 'duplicate');
  const near = preview.rows.filter((r) => r.status === 'near_duplicate');
  const fresh = preview.rows.filter((r) => r.status === 'new');
  const dupes = preview.rows.filter((r) => r.status === 'duplicate');
  const [accept, setAccept] = useState(
    () => new Set(transfers.filter((r) => r.transfer?.confidence === 'high').map((r) => r.index)),
  );
  const [include, setInclude] = useState(() => new Set<number>());
  const [showAll, setShowAll] = useState(false);
  /** Categories picked in the preview, by row index. Saved as manual + remembered for the payee. */
  const [picks, setPicks] = useState(() => new Map<number, string>());
  const [pickFor, setPickFor] = useState<(typeof preview.rows)[number] | null>(null);
  const statement = useMemo(() => {
    const t = { debit: 0, credit: 0, debits: 0, credits: 0 };
    for (const r of preview.rows) {
      if (r.direction === 'out') {
        t.debit += r.amountPaise;
        t.debits++;
      } else {
        t.credit += r.amountPaise;
        t.credits++;
      }
    }
    return t;
  }, [preview.rows]);

  /** A pick applies to every row of the same payee and direction in this statement. */
  function pick(row: (typeof preview.rows)[number], categoryId: string) {
    const next = new Map(picks);
    for (const r of preview.rows) {
      const same =
        r.index === row.index ||
        (row.payee !== null && r.payee === row.payee && r.direction === row.direction);
      if (same && r.status !== 'duplicate') next.set(r.index, categoryId);
    }
    setPicks(next);
  }
  const editable = (r: (typeof preview.rows)[number]) =>
    !(r.transfer && accept.has(r.index)) ? () => setPickFor(r) : undefined;
  const toImport = fresh.length + include.size;
  const net = useMemo(
    () =>
      fresh.reduce((acc, r) => acc + (r.direction === 'in' ? r.amountPaise : -r.amountPaise), 0),
    [fresh],
  );

  const toggle = (set: Set<number>, setter: (s: Set<number>) => void, i: number) => {
    const next = new Set(set);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setter(next);
  };

  async function confirm() {
    try {
      const r = await commit.mutateAsync({
        importId: step.importId,
        body: {
          includeNearDuplicates: [...include],
          acceptTransfers: [...accept],
          categoryOverrides: [...picks]
            .filter(([index]) => !accept.has(index))
            .map(([index, categoryId]) => ({ index, categoryId })),
        },
      });
      toast.success(`Imported ${r.inserted} transactions`);
      onDone({
        inserted: r.inserted,
        skipped: r.skippedDuplicates,
        transfers: r.transfersLinked,
        categorized:
          r.categorized +
          [...picks.keys()].filter(
            (i) => !accept.has(i) && (fresh.some((f) => f.index === i) || include.has(i)),
          ).length,
      });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{step.file.name}</p>
          <p className="text-xs text-muted-foreground">
            {step.profileLabel} → {step.account.name}
          </p>
        </div>
        <Button variant="outline" onClick={onAdjust} className="shrink-0">
          Adjust columns
        </Button>
      </div>

      {step.duplicateOf && (
        <p
          role="alert"
          className="flex gap-2 rounded-lg bg-accent p-3 text-sm text-accent-foreground"
        >
          <AlertTriangle aria-hidden className="size-5 shrink-0" />
          You already imported this exact file
          {step.duplicateOf.committedAt
            ? ` on ${new Date(step.duplicateOf.committedAt).toLocaleDateString('en-IN')}`
            : ''}
          . Duplicates will be skipped.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 text-sm" aria-label="Summary">
        <Stat label="New" value={preview.summary.new} tone="text-income" />
        <Stat label="Already imported" value={preview.summary.duplicate} />
        <Stat
          label="Possible duplicates"
          value={preview.summary.nearDuplicate}
          tone={preview.summary.nearDuplicate ? 'text-expense' : undefined}
        />
        <Stat
          label="Unreadable rows"
          value={step.parseErrors.length}
          tone={step.parseErrors.length ? 'text-expense' : undefined}
        />
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Total debit ({statement.debits})</p>
          <Money paise={statement.debit} className="text-lg font-semibold" />
        </Card>
        <Card className="p-3">
          <p className="text-xs text-muted-foreground">Total credit ({statement.credits})</p>
          <Money paise={statement.credit} className="text-lg font-semibold" />
        </Card>
      </div>

      {preview.reconciliation && (
        <p
          role="status"
          className={cn(
            'rounded-lg p-3 text-sm',
            preview.reconciliation.matches
              ? 'bg-accent text-accent-foreground'
              : 'border border-expense/40 text-foreground',
          )}
        >
          {preview.reconciliation.matches ? (
            <>
              Balance after import matches the statement:{' '}
              <Money paise={preview.reconciliation.statementClosingPaise} />
            </>
          ) : (
            <>
              Statement closing balance is{' '}
              <Money paise={preview.reconciliation.statementClosingPaise} />, but Kharcha will show{' '}
              <Money paise={preview.reconciliation.projectedBalancePaise} /> (difference{' '}
              <Money
                paise={Math.abs(
                  preview.reconciliation.statementClosingPaise -
                    preview.reconciliation.projectedBalancePaise,
                )}
              />
              ). Check the account's opening balance and date.
            </>
          )}
        </p>
      )}

      {transfers.length > 0 && (
        <Section
          title={`Transfers detected (${transfers.length})`}
          hint="Ticked rows won't count as spending or income."
        >
          {transfers.map((r) => (
            <CheckRow
              key={r.index}
              row={r}
              checked={accept.has(r.index)}
              onToggle={() => toggle(accept, setAccept, r.index)}
              label={`Mark row ${r.sourceRow} as transfer`}
              detail={
                <span className="flex items-center gap-1 text-primary">
                  <ArrowLeftRight aria-hidden className="size-3" />
                  {r.transfer ? KIND_LABEL[r.transfer.kind] : ''}
                  {r.transfer?.counterpartTxnId ? ' · matched' : ''} — {r.transfer?.reason}
                </span>
              }
            />
          ))}
        </Section>
      )}

      {near.length > 0 && (
        <Section
          title={`Possible duplicates (${near.length})`}
          hint="Skipped unless you tick them."
        >
          {near.map((r) => (
            <CheckRow
              key={r.index}
              row={r}
              checked={include.has(r.index)}
              onToggle={() => toggle(include, setInclude, r.index)}
              label={`Import row ${r.sourceRow} anyway`}
              detail={
                r.match && (
                  <span>
                    Looks like {r.match.txnDate} · {r.match.narration ?? 'manual entry'} ·{' '}
                    {formatINR(r.match.amountPaise)}
                  </span>
                )
              }
            />
          ))}
        </Section>
      )}

      <Section
        title={`New transactions (${fresh.length})`}
        hint={
          fresh.length
            ? `Net ${net >= 0 ? '+' : '−'}${formatINR(Math.abs(net))} · tap a category to change it`
            : undefined
        }
      >
        {(showAll ? fresh : fresh.slice(0, 30)).map((r) => (
          <PreviewLine key={r.index} row={r} pickedId={picks.get(r.index)} onPick={editable(r)} />
        ))}
        {fresh.length > 30 && !showAll && (
          <button
            type="button"
            className="min-h-11 text-sm text-primary"
            onClick={() => setShowAll(true)}
          >
            Show all {fresh.length}
          </button>
        )}
      </Section>

      {dupes.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-muted-foreground">
            Already imported ({dupes.length}) — will be skipped
          </summary>
          <Card className="p-2">
            {dupes.map((r) => (
              <PreviewLine key={r.index} row={r} />
            ))}
          </Card>
        </details>
      )}

      {step.skippedRows.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-muted-foreground">
            Rows that aren't transactions ({step.skippedRows.length}) — skipped
          </summary>
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
            {step.skippedRows.map((s) => (
              <li key={s.sourceRow} className="flex min-w-0 gap-2">
                <span className="shrink-0 tabular-nums">Row {s.sourceRow}</span>
                <span className="shrink-0">{ROW_SKIP_REASON_LABEL[s.reason]}</span>
                <span className="min-w-0 truncate">{s.text}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {step.parseErrors.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm text-expense">
            Rows we couldn't read ({step.parseErrors.length})
          </summary>
          <ul className="text-xs text-muted-foreground">
            {step.parseErrors.map((e) => (
              <li key={e.sourceRow}>
                Row {e.sourceRow}: {e.message}
              </li>
            ))}
          </ul>
        </details>
      )}

      <CategoryPicker
        open={pickFor !== null}
        onOpenChange={(open) => !open && setPickFor(null)}
        direction={pickFor?.direction ?? 'out'}
        selectedId={pickFor ? (picks.get(pickFor.index) ?? pickFor.proposal?.categoryId) : null}
        title={pickFor?.payee ? `Category for ${pickFor.payee}` : 'Choose category'}
        onSelect={(c) => {
          if (pickFor) pick(pickFor, c.id);
          setPickFor(null);
        }}
      />

      <div className="sticky bottom-20 z-10 -mx-4 border-t border-border bg-background px-4 pt-3 pb-2">
        <Button
          className="w-full"
          disabled={toImport === 0 || commit.isPending}
          onClick={() => void confirm()}
        >
          {toImport === 0
            ? 'Nothing new to import'
            : `Import ${toImport} transaction${toImport === 1 ? '' : 's'}`}
        </Button>
      </div>
    </div>
  );
}
