import type { Sport } from '@courtbook/shared';

export const SPORT_LABELS: Record<Sport, string> = {
  BADMINTON: 'Cầu lông',
  PICKLEBALL: 'Pickleball',
};

/** Badminton courts are green, pickleball courts are blue (spec 12.1). */
export const SPORT_BACKGROUNDS: Record<Sport, string> = {
  BADMINTON: 'bg-court-badminton',
  PICKLEBALL: 'bg-court-pickleball',
};

export const SPORT_BORDERS: Record<Sport, string> = {
  BADMINTON: 'border-court-badminton',
  PICKLEBALL: 'border-court-pickleball',
};
