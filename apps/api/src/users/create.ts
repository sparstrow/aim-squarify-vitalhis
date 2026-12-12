import { passwordSchema, ROLES, type Role } from '@vitalhis/shared';
import { z } from 'zod';
import { withTransaction, type Db } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { hashPassword } from '../auth/password.ts';

export const newUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(200),
  role: z.enum(ROLES),
  password: passwordSchema,
});

export async function createUser(
  db: Db,
  input: { email: string; name: string; role: Role; password: string },
  createdBy: { userId: string | null; via: 'cli' | 'app' },
): Promise<string> {
  const u = newUserSchema.parse(input);
  const passwordHash = await hashPassword(u.password);
  return withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id`,
      [u.email, u.name, u.role, passwordHash],
    );
    const id = rows[0]!.id;
    await writeAudit(tx, {
      actorUserId: createdBy.userId,
      action: 'user.created',
      outcome: 'success',
      entityType: 'user',
      entityId: id,
      metadata: { role: u.role, via: createdBy.via },
    });
    return id;
  });
}
