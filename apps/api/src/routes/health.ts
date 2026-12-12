import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/pool.ts';

/** Liveness + database reachability. Reveals nothing beyond up/down. */
export async function healthRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get('/api/health', async (_req, reply) => {
    try {
      await db.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
}
