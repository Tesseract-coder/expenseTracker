import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiGet, ApiRequestError } from './api';

const schema = z.object({ ok: z.boolean() });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('api client', () => {
  it('returns the parsed body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ok: true })),
    );
    await expect(apiGet('/x', schema)).resolves.toEqual({ ok: true });
    expect(vi.mocked(fetch).mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('sends an expired Access session to the sign-in hop, back to the current page', async () => {
    const opaque = { type: 'opaqueredirect', status: 0, ok: false } as Response;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => opaque),
    );
    const assign = vi.fn();
    vi.stubGlobal('location', { pathname: '/import', search: '?step=1', assign });
    const err = await apiGet('/accounts', schema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 401, code: 'session_expired' });
    expect(assign).toHaveBeenCalledWith('/api/auth/return?to=%2Fimport%3Fstep%3D1');
  });

  it('turns a network failure into a readable error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(apiGet('/x', schema)).rejects.toMatchObject({
      code: 'network_error',
      message: "Couldn't reach Kharcha. Check your connection and try again.",
    });
  });

  it('keeps API error codes and messages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'not_found', message: 'Nope', requestId: 'r1' } },
          { status: 404 },
        ),
      ),
    );
    await expect(apiGet('/x', schema)).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
      message: 'Nope',
    });
  });
});
