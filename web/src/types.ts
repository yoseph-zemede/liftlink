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

export interface Me {
  user: User; clients: number; trainers: number; startParam: string | null;
  invitations: number; // invitations from coaches waiting for an answer
  has_profile: boolean; // whether the fitness profile has been filled in
}
