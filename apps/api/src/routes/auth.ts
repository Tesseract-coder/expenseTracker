import { Hono } from 'hono';
import type { AppEnv } from '../env';

/** Only same-site app paths: one leading slash, no scheme or host, never back into the API. */
const SAFE_PATH = /^\/(?![/\\])(?!api(?:\/|$))[^\s\\]*$/;

/**
 * Re-sign-in hop. The app navigates here when an API call bounced off Cloudflare Access (expired
 * session). `/api/*` is excluded from the service worker's navigation fallback, so this request
 * reaches the network: Access shows its login, then lets it through, and we send the user back.
 */
export const authRoutes = new Hono<AppEnv>().get('/return', (c) => {
  const to = c.req.query('to') ?? '/';
  return c.redirect(SAFE_PATH.test(to) ? to : '/', 302);
});
