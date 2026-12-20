import type { Env } from '../env';
import { log } from '../lib/logger';
import { refreshRecurring } from '../services/recurring';

/** Audit entries (undo history) are kept for 180 days. */
export const AUDIT_RETENTION_DAYS = 180;
/** Previews never committed (an abandoned import) are dropped after 7 days. */
export const PREVIEW_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Daily cron (02:00 IST): rebuild recurring-payment caches (statuses like "stopped" depend on
 * today), prune old audit entries and abandoned import previews. Logs counts only, never financial
 * data.
 */
export async function runDailyJobs(env: Env, now = Date.now()) {
  const { results: users } = await env.DB.prepare('select id from users').all<{ id: string }>();
  let series = 0;
  for (const u of users) series += await refreshRecurring(env.DB, u.id);
  const [pruned, previews] = await env.DB.batch([
    env.DB.prepare('delete from audit_log where created_at < ?1').bind(
      now - AUDIT_RETENTION_DAYS * DAY_MS,
    ),
    env.DB.prepare('delete from import_previews where created_at < ?1').bind(
      now - PREVIEW_RETENTION_DAYS * DAY_MS,
    ),
  ]);
  const summary = {
    users: users.length,
    series,
    prunedAudit: pruned?.meta.changes ?? 0,
    prunedPreviews: previews?.meta.changes ?? 0,
  };
  log.info('daily_jobs', summary);
  return summary;
}
