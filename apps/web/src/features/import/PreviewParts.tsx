import type { PreviewRow } from '@kharcha/shared';
import { useCategoryMap } from '@/app/queries';
import { Money } from '@/components/Money';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/** Building blocks of the import preview, shared by statement files and pasted SMS alerts. */
export const KIND_LABEL = {
  self_transfer: 'Transfer between your accounts',
  cc_bill_payment: 'Credit card bill payment',
  atm_cash: 'Cash withdrawal → Cash account',
};

export function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string | undefined;
}) {
  return (
    <Card className="p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-xl font-semibold tabular-nums', tone)}>{value}</p>
    </Card>
  );
}

export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      <Card className="divide-y divide-border p-1">{children}</Card>
    </section>
  );
}

export function PreviewLine({
  row,
  pickedId,
  onPick,
}: {
  row: PreviewRow;
  /** Category chosen in the preview (overrides the engine's proposal). */
  pickedId?: string | undefined;
  /** When given, the category becomes a button that opens a picker. */
  onPick?: (() => void) | undefined;
}) {
  const { byId } = useCategoryMap();
  const categoryId = pickedId ?? row.proposal?.categoryId;
  const category = categoryId ? byId.get(categoryId) : undefined;
  const label = category ? category.name : 'Uncategorized';
  const tone = category ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-400';
  return (
    <div className="flex items-center gap-2 px-2 py-2 text-sm">
      <span className="w-20 shrink-0 text-xs text-muted-foreground tabular-nums">
        {row.txnDate}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{row.payee ?? row.narration}</span>
        {row.status !== 'duplicate' &&
          (onPick ? (
            <button
              type="button"
              onClick={onPick}
              aria-label={`Change category for row ${row.sourceRow}: ${label}`}
              className={cn(
                '-my-2 flex min-h-11 min-w-0 items-center self-start text-left text-xs underline decoration-dotted underline-offset-2',
                tone,
              )}
            >
              <span className="truncate">
                {label}
                {pickedId ? ' · your pick' : ''}
              </span>
            </button>
          ) : (
            <span className={cn('truncate text-xs', tone)}>{label}</span>
          ))}
      </span>
      <Money
        paise={row.amountPaise}
        direction={row.direction}
        className="shrink-0 text-xs font-medium"
      />
    </div>
  );
}

export function CheckRow({
  row,
  checked,
  onToggle,
  label,
  detail,
}: {
  row: PreviewRow;
  checked: boolean;
  onToggle: () => void;
  label: string;
  detail: React.ReactNode;
}) {
  return (
    <label className="flex min-h-14 cursor-pointer items-start gap-3 px-2 py-2">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={onToggle}
        className="mt-1 size-5 shrink-0 accent-[var(--primary)]"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm">
        <span className="flex justify-between gap-2">
          <span className="truncate">
            {row.txnDate} · {row.narration}
          </span>
          <Money
            paise={row.amountPaise}
            direction={row.direction}
            className="shrink-0 text-xs font-medium"
          />
        </span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  );
}
