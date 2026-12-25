import { ChevronLeft, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Outlet, useLocation, useMatches, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { usePreferences } from '@/lib/preferences';
import { LabelSheetProvider } from '@/features/categorize/LabelSheet';
import { TransactionSheetProvider } from '@/features/transactions/TransactionSheet';
import { BottomNav } from './BottomNav';
import { isDrillDown, parentOf, showsBack } from './navigation';

interface RouteHandle {
  title?: string;
}

function BackButton() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="-ml-2"
      aria-label="Back"
      onClick={() =>
        // "default" means this is the first entry of the session: there is nothing to go back to.
        location.key === 'default' ? navigate(parentOf(location.pathname)) : navigate(-1)
      }
    >
      <ChevronLeft aria-hidden className="size-6" />
    </Button>
  );
}

export function AppLayout() {
  const { privacy, setPrivacy } = usePreferences();
  const matches = useMatches();
  const { pathname, state } = useLocation();
  // Remember a drill-down into a tab while the user stays on it (adjusting state during render).
  const [drillPath, setDrillPath] = useState<string | null>(null);
  const nextDrillPath = isDrillDown(state) ? pathname : drillPath === pathname ? drillPath : null;
  if (nextDrillPath !== drillPath) setDrillPath(nextDrillPath);
  const showBack = showsBack(pathname, state, nextDrillPath);
  const title =
    [...matches]
      .reverse()
      .map((m) => (m.handle as RouteHandle | undefined)?.title)
      .find(Boolean) ?? 'Kharcha';

  return (
    <LabelSheetProvider>
      <TransactionSheetProvider>
        <div className="mx-auto flex min-h-full max-w-lg flex-col">
          <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-background/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur">
            <div className="flex min-w-0 items-center gap-1">
              {showBack && <BackButton />}
              <h1 key={title} className="animate-title-in truncate py-3 text-lg font-semibold">
                {title}
              </h1>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setPrivacy(!privacy)}
              aria-pressed={privacy}
              aria-label={privacy ? 'Show amounts' : 'Hide amounts'}
            >
              {privacy ? (
                <EyeOff aria-hidden className="size-5" />
              ) : (
                <Eye aria-hidden className="size-5" />
              )}
            </Button>
          </header>
          <main className="flex-1 px-4 pt-4 pb-24">
            {/* Keyed by path: each screen fades in; filter changes (search params) don't re-animate. */}
            <div key={pathname} className="animate-page-in">
              <Outlet />
            </div>
          </main>
          <BottomNav />
        </div>
      </TransactionSheetProvider>
    </LabelSheetProvider>
  );
}
