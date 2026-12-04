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
}

export interface Me { user: User; clients: number; trainers: number; startParam: string | null }
