import type { Unit } from './plates';

export interface User {
  id: string;
  first_name: string;
  username: string | null;
  unit: Unit;
  week_start?: 0 | 1;
  is_trainer: boolean;
  gym_name: string | null;
  location: string | null;
  onboarded_at: string | null;
  discoverable: boolean;
  has_photo?: boolean;
  photo_updated_at?: string | null;
  has_pin?: boolean;
}

export interface SubscriptionInfo {
  status: 'trialing' | 'active' | 'expired';
  access_allowed: boolean;
  enforced: boolean;
  trial_days: number;
  trial_ends_at: string | null;
  expires_at: string | null;
  days_left: number;
  plan_name: string | null;
}

export interface Me {
  user: User; clients: number; trainers: number; startParam: string | null;
  invitations: number; // invitations from coaches waiting for an answer
  coach_requests?: number; // incoming coaching requests from trainees waiting for an answer
  has_profile: boolean; // whether the fitness profile has been filled in
  support_telegram_username?: string | null;
  subscription?: SubscriptionInfo;
}
