import { Prisma, LoyaltyReward } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../middlewares/error.middleware';
import * as notifications from './notification.service';
import type { UpdateLoyaltySettingsInput } from '../schemas/loyalty.schema';
import { findUserByEmail, normalizeEmail } from '../lib/email';

type Tx = Prisma.TransactionClient;
type Identity = { userId: string | null; email: string };
export async function getSettings(tx: Tx = prisma) {
  return tx.loyaltySettings.findUniqueOrThrow({ where: { id: 1 } });
}
// One lock order for awarding, claiming, manual adjustments, redemption and settings.
// Low-volume shop: serialize loyalty writes, not the rest of the booking system.
export async function lockProgram(tx: Tx) {
  await tx.$queryRaw`SELECT id FROM loyalty_settings WHERE id=1 FOR UPDATE`;
}
const scope = (who: Identity) => (who.userId ? { userId: who.userId } : { userId: null, email: who.email });
async function resolveIdentity(tx: Tx, search: string): Promise<Identity> {
  const user = search.includes('@')
    ? await findUserByEmail(search, tx)
    : await tx.user.findUnique({ where: { id: search } });
  if (user) {
    if (user.role !== 'CLIENT') {
      throw new AppError(400, 'Las cuentas del equipo no participan en fidelidad');
    }
    // Searching an account is different from searching an unverified guest email.
    if (user.id === search || user.emailVerified)
      return { userId: user.id, email: normalizeEmail(user.email) };
  }
  if (!search.includes('@')) throw new AppError(404, 'Cliente no encontrado');
  return { userId: null, email: normalizeEmail(search) };
}
async function eligibleIdentity(tx: Tx, who: Identity) {
  const owner = who.userId
    ? await tx.user.findUnique({ where: { id: who.userId } })
    : await findUserByEmail(who.email, tx);
  return !owner || owner.role === 'CLIENT';
}
async function generateRewards(tx: Tx, who: Identity) {
  const settings = await getSettings(tx);
  const created: LoyaltyReward[] = [];
  if (!settings.isActive) return created;
  if (!(await eligibleIdentity(tx, who))) return created;
  for (;;) {
    const free = await tx.loyaltyStamp.findMany({
      where: { ...scope(who), rewardId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: settings.stampsRequired,
      select: { id: true },
    });
    if (free.length < settings.stampsRequired) break;
    const reward = await tx.loyaltyReward.create({
      data: {
        ...who,
        description: settings.rewardDescription,
        expiresAt:
          settings.rewardValidityDays === null
            ? null
            : new Date(Date.now() + settings.rewardValidityDays * 86400000),
      },
    });
    const result = await tx.loyaltyStamp.updateMany({
      where: { id: { in: free.map((s) => s.id) }, rewardId: null },
      data: { rewardId: reward.id },
    });
    if (result.count !== settings.stampsRequired)
      throw new AppError(409, 'La tarjeta cambió. Intenta nuevamente.');
    created.push(reward);
  }
  return created;
}
export async function sendRewardEmails(
  rewards: Array<{ email: string; description: string; expiresAt: Date | null }>,
) {
  await Promise.all(
    rewards.map((r) =>
      notifications
        .notifyLoyaltyRewardEarned({ name: 'cliente', email: r.email }, r)
        .catch((err) => console.error('[email:loyalty]', err)),
    ),
  );
}
export interface StampableAppointment {
  id: string;
  clientId: string | null;
  guestEmail?: string | null;
  barberId: string;
  pricePaid: Prisma.Decimal | number | string;
  service: { countsForLoyalty: boolean };
}
export async function awardStampForCompletedAppointment(tx: Tx, appt: StampableAppointment) {
  const none = { stampAwarded: false, rewardsCreated: [] as Awaited<ReturnType<typeof generateRewards>> };
  if (!appt.service.countsForLoyalty || new Prisma.Decimal(appt.pricePaid).lte(0)) return none;
  await lockProgram(tx);
  if (!(await getSettings(tx)).isActive) return none;
  if (await tx.loyaltyStamp.findUnique({ where: { appointmentId: appt.id } })) return none;
  let who: Identity;
  if (appt.clientId) {
    const user = await tx.user.findUniqueOrThrow({ where: { id: appt.clientId } });
    if (user.role !== 'CLIENT') return none;
    who = { userId: user.id, email: normalizeEmail(user.email) };
  } else {
    if (!appt.guestEmail) return none;
    const email = normalizeEmail(appt.guestEmail);
    const owner = await findUserByEmail(email, tx);
    // A staff email must not open a parallel guest card. The booking still completes.
    if (owner && owner.role !== 'CLIENT') return none;
    who = { userId: owner?.emailVerified ? owner.id : null, email };
  }
  await tx.loyaltyStamp.create({ data: { ...who, appointmentId: appt.id, barberId: appt.barberId } });
  return { stampAwarded: true, rewardsCreated: await generateRewards(tx, who) };
}
// Called inside email verification's transaction, before making the address verified.
export async function claimVerifiedEmail(tx: Tx, userId: string) {
  await lockProgram(tx);
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.role !== 'CLIENT') return [];
  const who = { userId, email: normalizeEmail(user.email) };
  const claim = { where: { userId: null, email: who.email }, data: { userId } };
  await tx.loyaltyStamp.updateMany(claim);
  await tx.loyaltyReward.updateMany(claim);
  await tx.loyaltyAdjustment.updateMany(claim);
  return generateRewards(tx, who);
}
async function card(tx: Tx, who: Identity) {
  const settings = await getSettings(tx);
  const [freeStamps, rewards, stamps, adjustments] = await Promise.all([
    tx.loyaltyStamp.count({ where: { ...scope(who), rewardId: null } }),
    tx.loyaltyReward.findMany({
      where: scope(who),
      orderBy: { earnedAt: 'desc' },
      take: 50,
      select: {
        id: true,
        description: true,
        status: true,
        earnedAt: true,
        expiresAt: true,
        redeemedAt: true,
      },
    }),
    tx.loyaltyStamp.findMany({
      where: scope(who),
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, createdAt: true, rewardId: true, appointmentId: true, adjustmentId: true },
    }),
    tx.loyaltyAdjustment.findMany({
      where: scope(who),
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, delta: true, reason: true, createdAt: true },
    }),
  ]);
  return {
    ...who,
    ...settings,
    freeStamps,
    rewards: rewards.map((r) => ({
      ...r,
      status: r.status === 'AVAILABLE' && r.expiresAt && r.expiresAt < new Date() ? 'EXPIRED' : r.status,
    })),
    stamps,
    adjustments,
  };
}
export async function getCard(userId: string) {
  return prisma.$transaction(
    async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      return {
        ...(await card(tx, { userId, email: normalizeEmail(user.email) })),
        needsEmailVerification: !user.emailVerified,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function getAdminCard(search: string) {
  return prisma.$transaction(
    async (tx) => {
      const result = await card(tx, await resolveIdentity(tx, search));
      const account = search.includes('@') ? await findUserByEmail(search, tx) : null;
      return {
        ...result,
        unverifiedAccountId: account?.role === 'CLIENT' && !account.emailVerified ? account.id : undefined,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
export async function adjustStamps(adminId: string, search: string, delta: number, reason: string) {
  const result = await prisma.$transaction(async (tx) => {
    await lockProgram(tx);
    const who = await resolveIdentity(tx, search);
    const free =
      delta < 0
        ? await tx.loyaltyStamp.findMany({
            where: { ...scope(who), rewardId: null },
            orderBy: { createdAt: 'desc' },
            take: -delta,
            select: { id: true },
          })
        : [];
    if (free.length < -delta) throw new AppError(400, 'El ajuste dejaría la tarjeta en negativo');
    const adjustment = await tx.loyaltyAdjustment.create({ data: { ...who, adminId, delta, reason } });
    if (delta > 0)
      await tx.loyaltyStamp.createMany({
        data: Array.from({ length: delta }, () => ({ ...who, adjustmentId: adjustment.id })),
      });
    else await tx.loyaltyStamp.deleteMany({ where: { id: { in: free.map((s) => s.id) }, rewardId: null } });
    return { adjustment, rewardsCreated: await generateRewards(tx, who) };
  });
  await sendRewardEmails(result.rewardsCreated);
  return { ...result, card: await getAdminCard(search) };
}
export async function updateSettings(data: UpdateLoyaltySettingsInput) {
  const result = await prisma.$transaction(
    async (tx) => {
      await lockProgram(tx);
      const settings = await tx.loyaltySettings.update({ where: { id: 1 }, data });
      const identities = await tx.loyaltyStamp.findMany({
        where: { rewardId: null },
        distinct: ['userId', 'email'],
        select: { userId: true, email: true },
      });
      const rewards = [];
      for (const who of identities) rewards.push(...(await generateRewards(tx, who)));
      return { settings, rewards };
    },
    { timeout: 30000 },
  );
  await sendRewardEmails(result.rewards);
  return result.settings;
}
export async function redeemByAdmin(adminId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockProgram(tx);
    const reward = await tx.loyaltyReward.findUnique({ where: { id } });
    if (!reward) throw new AppError(409, 'Premio no disponible, reservado o vencido');
    if (!(await eligibleIdentity(tx, reward)))
      throw new AppError(400, 'Las cuentas del equipo no participan en fidelidad');
    const result = await tx.loyaltyReward.updateMany({
      where: { id, status: 'AVAILABLE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      data: { status: 'REDEEMED', redeemedAt: new Date(), redeemedById: adminId },
    });
    if (!result.count) throw new AppError(409, 'Premio no disponible, reservado o vencido');
    return tx.loyaltyReward.findUniqueOrThrow({ where: { id } });
  });
}
export async function reserveReward(
  tx: Tx,
  userId: string,
  rewardId: string,
  service: { countsForLoyalty: boolean },
) {
  await lockProgram(tx);
  const reward = await tx.loyaltyReward.findUnique({ where: { id: rewardId } });
  if (!reward || reward.userId !== userId) throw new AppError(404, 'Recompensa no encontrada');
  if (!(await eligibleIdentity(tx, reward)))
    throw new AppError(400, 'Las cuentas del equipo no participan en fidelidad');
  if (!service.countsForLoyalty) throw new AppError(400, 'Esta recompensa no aplica a este servicio');
  if (reward.description !== 'Corte gratis') throw new AppError(400, 'Este premio se canjea con la barbería');
  if (reward.expiresAt && reward.expiresAt < new Date()) throw new AppError(400, 'Tu recompensa venció');
  const result = await tx.loyaltyReward.updateMany({
    where: {
      id: rewardId,
      userId,
      status: 'AVAILABLE',
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    data: { status: 'RESERVED' },
  });
  if (!result.count)
    throw new AppError(409, 'El premio ya no está disponible o venció. Recarga tus premios.');
}
export async function releaseRewardForCancelledAppointment(
  tx: Tx,
  appt: { id: string; loyaltyRewardId: string | null },
) {
  if (!appt.loyaltyRewardId) return;
  await lockProgram(tx);
  const r = await tx.loyaltyReward.findUnique({ where: { id: appt.loyaltyRewardId } });
  if (!r) throw new AppError(409, 'El premio asociado ya no está disponible. Recarga la cita.');
  const released = await tx.loyaltyReward.updateMany({
    where: { id: r.id, status: 'RESERVED', appointment: { is: { id: appt.id, status: 'CANCELLED' } } },
    data: { status: r.expiresAt && r.expiresAt < new Date() ? 'EXPIRED' : 'AVAILABLE' },
  });
  if (released.count !== 1)
    throw new AppError(409, 'El premio asociado ya no está reservado. No se canceló la cita.');
  const unlinked = await tx.appointment.updateMany({
    where: { id: appt.id, loyaltyRewardId: r.id, status: 'CANCELLED' },
    data: { loyaltyRewardId: null },
  });
  if (unlinked.count !== 1)
    throw new AppError(409, 'La cita cambió mientras se liberaba el premio. Recarga la cita.');
}
export async function redeemRewardForCompletedAppointment(
  tx: Tx,
  appt: { id: string; loyaltyRewardId: string | null },
  actorUserId: string,
) {
  if (!appt.loyaltyRewardId) return;
  await lockProgram(tx);
  // Actor is the assigned barber/admin already authorized by updateAppointmentStatus.
  // Honor an existing reservation even if its owner later joined the staff.
  const redeemed = await tx.loyaltyReward.updateMany({
    where: {
      id: appt.loyaltyRewardId,
      status: 'RESERVED',
      appointment: { is: { id: appt.id, status: 'COMPLETED', pricePaid: 0 } },
    },
    data: { status: 'REDEEMED', redeemedAt: new Date(), redeemedById: actorUserId },
  });
  if (redeemed.count !== 1)
    throw new AppError(409, 'El premio asociado ya no está reservado. No se completó la cita.');
}
export async function rewardHints<T extends { clientId?: string | null; guestEmail?: string | null }>(
  appointments: T[],
) {
  const users = appointments.flatMap((a) => (a.clientId ? [a.clientId] : []));
  const emails = appointments.flatMap((a) => (a.guestEmail ? [normalizeEmail(a.guestEmail)] : []));
  const staffEmails = emails.length
    ? await prisma.$queryRaw<
        Array<{ email: string }>
      >`SELECT lower(trim(email)) AS email FROM users WHERE lower(trim(email)) IN (${Prisma.join(emails)}) AND role <> 'CLIENT'`
    : [];
  const eligibleEmails = emails.filter((email) => !staffEmails.some((row) => row.email === email));
  const rewards = await prisma.loyaltyReward.findMany({
    where: {
      status: 'AVAILABLE',
      AND: [
        { OR: [{ userId: { in: users } }, { email: { in: eligibleEmails } }] },
        { OR: [{ userId: null }, { user: { is: { role: 'CLIENT' } } }] },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      ],
    },
    select: { userId: true, email: true },
  });
  return appointments.map((a) => ({
    ...a,
    hasAvailableReward: rewards.some((r) =>
      a.clientId ? r.userId === a.clientId : !!a.guestEmail && r.email === normalizeEmail(a.guestEmail),
    ),
  }));
}
