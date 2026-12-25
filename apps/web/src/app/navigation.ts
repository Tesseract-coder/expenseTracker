/** The bottom-nav tabs; every other screen gets a back button. */
export const TABS = new Set(['/', '/transactions', '/reports', '/more']);

/** Link state for drill-downs into a tab (e.g. Home → Transactions): the tab then shows Back. */
export const DRILL_DOWN = { drillDown: true } as const;

export const isDrillDown = (state: unknown) =>
  (state as { drillDown?: boolean } | null)?.drillDown === true;

/**
 * `drillPath` is the tab last entered by a drill-down. Filter edits replace the URL (and drop the
 * history state), so the layout remembers the path instead of relying on the state alone.
 */
export function showsBack(pathname: string, state: unknown, drillPath: string | null): boolean {
  return !TABS.has(pathname) || isDrillDown(state) || drillPath === pathname;
}

/** Where "back" goes when the screen was opened directly (no in-app history). */
export function parentOf(pathname: string): string {
  if (pathname.startsWith('/more/') || pathname.startsWith('/import')) return '/more';
  return '/';
}
