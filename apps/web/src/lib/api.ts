import type { z } from 'zod';
import { apiErrorSchema } from '@kharcha/shared';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * Cloudflare Access answers an expired session with a redirect to its login page on another
 * origin, which `fetch` can't follow (the browser reports only "Failed to fetch"). The service
 * worker serves the app shell from cache, so a plain reload would never reach Access either.
 * Navigate through `/api/auth/return` instead: it is never served by the service worker, so Access
 * shows its login, then the Worker sends the user back to where they were.
 */
export function signInAgain() {
  const here = window.location.pathname + window.location.search;
  window.location.assign(`/api/auth/return?to=${encodeURIComponent(here)}`);
}

async function request<T extends z.ZodType>(
  method: string,
  path: string,
  schema: T | null,
  body?: unknown,
): Promise<z.infer<T>> {
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      // The API never redirects; a redirect means Access wants a fresh sign-in.
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        ...(body === undefined || isForm ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(
      0,
      'network_error',
      "Couldn't reach Kharcha. Check your connection and try again.",
    );
  }
  if (res.type === 'opaqueredirect') {
    signInAgain();
    throw new ApiRequestError(
      401,
      'session_expired',
      'Your sign-in has expired. Taking you to the sign-in page…',
    );
  }
  const json: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = apiErrorSchema.safeParse(json);
    throw new ApiRequestError(
      res.status,
      parsed.success ? parsed.data.error.code : 'http_error',
      parsed.success ? parsed.data.error.message : `Request failed (${res.status})`,
      parsed.success ? (parsed.data.error.issues ?? []) : [],
    );
  }
  return (schema ? schema.parse(json) : json) as z.infer<T>;
}

/** Typed API calls; responses are validated with the shared Zod schemas. */
export const apiGet = <T extends z.ZodType>(path: string, schema: T) =>
  request('GET', path, schema);
export const apiPost = <T extends z.ZodType>(path: string, body: unknown, schema: T) =>
  request('POST', path, schema, body);
export const apiPatch = <T extends z.ZodType>(path: string, body: unknown, schema: T) =>
  request('PATCH', path, schema, body);
export const apiPut = <T extends z.ZodType>(path: string, body: unknown, schema: T) =>
  request('PUT', path, schema, body);
/** Multipart upload; the browser sets the boundary header. */
export const apiUpload = <T extends z.ZodType>(path: string, form: FormData, schema: T) =>
  request('POST', path, schema, form);
export const apiDelete = <T extends z.ZodType>(path: string, schema: T | null = null) =>
  request('DELETE', path, schema);

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}
