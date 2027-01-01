import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  reserveReward,
  releaseRewardForCancelledAppointment,
  redeemRewardForCompletedAppointment,
} from './loyalty.service';

const mock = {
  user: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
  loyaltyReward: { findUnique: vi.fn(), updateMany: vi.fn() },
  appointment: { update: vi.fn(), updateMany: vi.fn() },
};
const tx = mock as unknown as Prisma.TransactionClient;
beforeEach(() => {
  vi.resetAllMocks();
  mock.$queryRaw.mockResolvedValue([]);
  mock.user.findUnique.mockResolvedValue({ id: 'client', role: 'CLIENT' });
  mock.loyaltyReward.findUnique.mockResolvedValue({
    id: 'reward',
    userId: 'client',
    description: 'Corte gratis',
    status: 'AVAILABLE',
    expiresAt: new Date(Date.now() + 60000),
  });
  mock.loyaltyReward.updateMany.mockResolvedValue({ count: 1 });
  mock.appointment.update.mockResolvedValue({});
  mock.appointment.updateMany.mockResolvedValue({ count: 1 });
});
describe('loyalty transition invariants', () => {
  it('rejects a legacy staff reward even with a stale client session', async () => {
    mock.user.findUnique.mockResolvedValue({ id: 'client', role: 'BARBER' });
    await expect(reserveReward(tx, 'client', 'reward', { countsForLoyalty: true })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mock.loyaltyReward.updateMany).not.toHaveBeenCalled();
  });
  it('checks expiry in the atomic reservation predicate', async () => {
    await reserveReward(tx, 'client', 'reward', { countsForLoyalty: true });
    expect(mock.loyaltyReward.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
        }),
      }),
    );
  });
  it('rejects a reservation whose atomic update lost the race', async () => {
    mock.loyaltyReward.updateMany.mockResolvedValue({ count: 0 });
    await expect(reserveReward(tx, 'client', 'reward', { countsForLoyalty: true })).rejects.toMatchObject({
      statusCode: 409,
    });
  });
  it('rejects completion if RESERVED was not transitioned', async () => {
    mock.loyaltyReward.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      redeemRewardForCompletedAppointment(tx, { id: 'appointment', loyaltyRewardId: 'reward' }, 'staff'),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
  it('audits the authenticated staff actor on successful completion', async () => {
    await redeemRewardForCompletedAppointment(tx, { id: 'appointment', loyaltyRewardId: 'reward' }, 'staff');
    expect(mock.loyaltyReward.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'reward', status: 'RESERVED' }),
        data: expect.objectContaining({
          status: 'REDEEMED',
          redeemedAt: expect.any(Date),
          redeemedById: 'staff',
        }),
      }),
    );
  });
  it('keeps the appointment link if release did not transition the reward', async () => {
    mock.loyaltyReward.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      releaseRewardForCancelledAppointment(tx, { id: 'appointment', loyaltyRewardId: 'reward' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(mock.appointment.update).not.toHaveBeenCalled();
    expect(mock.appointment.updateMany).not.toHaveBeenCalled();
  });
  it('clears only the matching cancelled appointment after effective release', async () => {
    mock.loyaltyReward.findUnique.mockResolvedValue({ id: 'reward', status: 'RESERVED', expiresAt: null });
    await releaseRewardForCancelledAppointment(tx, { id: 'appointment', loyaltyRewardId: 'reward' });
    expect(mock.appointment.updateMany).toHaveBeenCalledWith({
      where: { id: 'appointment', loyaltyRewardId: 'reward', status: 'CANCELLED' },
      data: { loyaltyRewardId: null },
    });
  });
  it('rejects unlinking a changed appointment so the caller rolls back release', async () => {
    mock.loyaltyReward.findUnique.mockResolvedValue({ id: 'reward', status: 'RESERVED', expiresAt: null });
    mock.appointment.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      releaseRewardForCancelledAppointment(tx, { id: 'appointment', loyaltyRewardId: 'reward' }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
