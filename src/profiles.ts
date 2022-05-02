import { requireRule } from "./units.js";

export type Format = "Test" | "ODI" | "T20I";
export type Side = 0 | 1;

export interface Profile {
  id: string;
  title: string;
  format: Format;
  formatLimit: number | null;
  chaseMinimum: number;
  scheduledDays: number;
  superOvers: boolean;
  source: string;
  edition: string;
}

export const profiles = {
  "icc-men-test-2026-10": {
    id: "icc-men-test-2026-10", title: "ICC men's Test", format: "Test", formatLimit: null,
    chaseMinimum: 0, scheduledDays: 5, superOvers: false, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/a8114zro5tkioifz0jqg.pdf",
  },
  "icc-men-odi-2026-10": {
    id: "icc-men-odi-2026-10", title: "ICC men's ODI", format: "ODI", formatLimit: 300,
    chaseMinimum: 120, scheduledDays: 1, superOvers: true, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/bxkzkcyvfn6tvi70zh0w.pdf",
  },
  "icc-men-t20i-2026-10": {
    id: "icc-men-t20i-2026-10", title: "ICC men's T20I", format: "T20I", formatLimit: 120,
    chaseMinimum: 30, scheduledDays: 1, superOvers: true, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/bsxcho7ufe2pjban0wjp.pdf",
  },
} as const satisfies Record<string, Profile>;

export type ProfileId = keyof typeof profiles;

export function profile(id: string): Profile {
  requireRule(Object.hasOwn(profiles, id), "profile", "This playing-conditions edition is unavailable.");
  return profiles[id as ProfileId];
}

export function followOnThreshold(scheduledDays: number, firstDay: number): number {
  const remainingDays = scheduledDays - firstDay + 1;
  if (remainingDays >= 5) return 200;
  if (remainingDays >= 3) return 150;
  return remainingDays === 2 ? 100 : 75;
}

export function bowlingQuota(allocatedBalls: number, legalBallsBowled: number): number {
  const allocatedOvers = Math.ceil(allocatedBalls / 6);
  const whole = Math.floor(allocatedOvers / 5) * 6;
  return legalBallsBowled > whole ? whole + (allocatedOvers % 5 > 0 ? 6 : 0) : whole;
}
