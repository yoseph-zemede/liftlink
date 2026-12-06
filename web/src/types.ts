import type { Unit } from './plates';

export interface User {
  id: string;
  first_name: string;
  username: string | null;
  unit: Unit;
  is_trainer: boolean;
  gym_name: string | null;
  location: string | null;
  onboarded_at: string | null;
  discoverable: boolean;
}

export interface Me {
  user: User; clients: number; trainers: number; startParam: string | null;
  invitations: number; // invitations from coaches waiting for an answer
  has_profile: boolean; // whether the fitness profile has been filled in
}
