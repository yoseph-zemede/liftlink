export const GOALS = ['muscle_gain', 'weight_loss', 'toning', 'strength', 'general_fitness', 'endurance'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABELS: Record<Goal, string> = {
  muscle_gain: 'Muscle gain', weight_loss: 'Weight loss', toning: 'Muscle toning', strength: 'Strength building',
  general_fitness: 'General fitness and health', endurance: 'Endurance',
};
export const GENDER_LABELS = { female: 'Female', male: 'Male', other: 'Other', prefer_not: 'Prefer not to say' } as const;
export const EXPERIENCE_LABELS = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' } as const;

export const SPECIALIZATION_LABELS: Record<string, string> = {
  strength: 'Strength', muscle_gain: 'Muscle gain', weight_loss: 'Weight loss', toning: 'Toning', endurance: 'Endurance',
  mobility: 'Mobility', sports_performance: 'Sports performance', nutrition: 'Nutrition guidance', rehab: 'Rehab and recovery',
  seniors: 'Training for seniors', prenatal: 'Prenatal and postnatal',
};
export const FORMAT_LABELS = { in_person: 'In person', online: 'Online' } as const;
