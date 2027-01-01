import { api } from '../lib/axios';
export interface LoyaltySettings {
  isActive: boolean;
  stampsRequired: number;
  rewardDescription: string;
  rewardValidityDays: number | null;
}
export interface Reward {
  id: string;
  description: string;
  status: 'AVAILABLE' | 'RESERVED' | 'REDEEMED' | 'EXPIRED';
  earnedAt: string;
  expiresAt: string | null;
  redeemedAt: string | null;
}
export interface LoyaltyCardData extends LoyaltySettings {
  userId: string | null;
  email: string;
  freeStamps: number;
  needsEmailVerification?: boolean;
  unverifiedAccountId?: string;
  rewards: Reward[];
  stamps: Array<{ id: string; createdAt: string; appointmentId: string | null; adjustmentId: string | null }>;
  adjustments: Array<{ id: string; delta: number; reason: string; createdAt: string }>;
}
export const loyaltyApi = {
  mine: () => api.get<LoyaltyCardData>('/users/me/loyalty'),
  settings: () => api.get<LoyaltySettings>('/admin/loyalty/settings'),
  updateSettings: (data: LoyaltySettings) => api.patch<LoyaltySettings>('/admin/loyalty/settings', data),
  search: (search: string) => api.get<LoyaltyCardData>('/admin/loyalty/cards', { params: { search } }),
  addStamp: (search: string, reason: string) => api.post('/admin/loyalty/stamps', { search, reason }),
  redeem: (id: string) => api.post(`/admin/loyalty/rewards/${id}/redeem`),
};
