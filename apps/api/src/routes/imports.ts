import { Hono } from 'hono';
import {
  importCommitRequestSchema,
  importCreateRequestSchema,
  importPreviewRequestSchema,
  parserProfileCreateSchema,
} from '@kharcha/shared';
import type { AppEnv } from '../env';
import { getDb } from '../db/client';
import { zv } from '../lib/validate';
import { rateLimit } from '../middleware/rateLimit';
import {
  commitImport,
  getImportFile,
  listImports,
  previewImport,
  revertImport,
  uploadStatement,
} from '../services/imports';
import { createParserProfile, listParserProfiles } from '../services/parserProfiles';

export const importRoutes = new Hono<AppEnv>()
  .get('/', async (c) => c.json({ imports: await listImports(getDb(c.env.DB), c.get('user').id) }))
  .post('/', rateLimit('upload'), zv('json', importCreateRequestSchema), async (c) =>
    c.json(await uploadStatement(getDb(c.env.DB), c.get('user').id, c.req.valid('json')), 201),
  )
  .post('/:id/preview', rateLimit('import'), zv('json', importPreviewRequestSchema), async (c) =>
    c.json(
      await previewImport(
        getDb(c.env.DB),
        c.env,
        c.get('user').id,
        c.req.param('id'),
        c.req.valid('json'),
      ),
    ),
  )
  .post('/:id/commit', rateLimit('import'), zv('json', importCommitRequestSchema), async (c) =>
    c.json(
      await commitImport(
        getDb(c.env.DB),
        c.env,
        c.get('user').id,
        c.req.param('id'),
        c.req.valid('json'),
      ),
    ),
  )
  .post('/:id/revert', rateLimit('import'), async (c) =>
    c.json({
      deleted: await revertImport(getDb(c.env.DB), c.env, c.get('user').id, c.req.param('id')),
    }),
  )
  .get('/:id/file', async (c) => {
    const { obj, fileName } = await getImportFile(
      getDb(c.env.DB),
      c.env,
      c.get('user').id,
      c.req.param('id'),
    );
    return new Response(obj.body, {
      headers: {
        'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
        'content-disposition': `attachment; filename="${fileName.replace(/[^\w.\- ]/g, '_')}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  });

export const parserProfileRoutes = new Hono<AppEnv>()
  .get('/', async (c) =>
    c.json({ profiles: await listParserProfiles(getDb(c.env.DB), c.get('user').id) }),
  )
  .post('/', zv('json', parserProfileCreateSchema), async (c) => {
    const profile = await createParserProfile(
      getDb(c.env.DB),
      c.get('user').id,
      c.req.valid('json'),
    );
    return c.json({ profile }, 201);
  });
