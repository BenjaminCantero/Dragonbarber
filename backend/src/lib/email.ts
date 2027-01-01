import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Literal equality: Prisma's insensitive equals uses ILIKE (% and _ are patterns). */
export async function findUserByEmail(email: string, tx: Prisma.TransactionClient = prisma) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM users WHERE lower(trim(email)) = ${normalizeEmail(email)} LIMIT 1
  `;
  return rows[0] ? tx.user.findUnique({ where: { id: rows[0].id } }) : null;
}
