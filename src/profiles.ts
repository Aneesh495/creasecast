import { requireRule } from "./units.js";

export type Format = "Test" | "ODI" | "T20I";
export type Side = 0 | 1;
export type Category = "men" | "women";

export interface Profile {
  id: string;
  title: string;
  format: Format;
  category: Category;
  formatLimit: number | null;
  chaseMinimum: number;
  scheduledDays: number;
  superOvers: boolean;
  source: string;
  edition: string;
  tournament?: "t20-group" | "t20-semifinal" | "t20-final";
}

export const profiles = {
  "icc-men-test-2026-10": {
    id: "icc-men-test-2026-10", title: "ICC men's Test", format: "Test", category: "men", formatLimit: null,
    chaseMinimum: 0, scheduledDays: 5, superOvers: false, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/a8114zro5tkioifz0jqg.pdf",
  },
  "icc-men-odi-2026-10": {
    id: "icc-men-odi-2026-10", title: "ICC men's ODI", format: "ODI", category: "men", formatLimit: 300,
    chaseMinimum: 120, scheduledDays: 1, superOvers: true, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/bxkzkcyvfn6tvi70zh0w.pdf",
  },
  "icc-men-t20i-2026-10": {
    id: "icc-men-t20i-2026-10", title: "ICC men's T20I", format: "T20I", category: "men", formatLimit: 120,
    chaseMinimum: 30, scheduledDays: 1, superOvers: true, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/bsxcho7ufe2pjban0wjp.pdf",
  },
  "icc-women-test-4d-2026-10": {
    id: "icc-women-test-4d-2026-10", title: "ICC women's four-day Test", format: "Test", category: "women", formatLimit: null,
    chaseMinimum: 0, scheduledDays: 4, superOvers: false, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/hbwwi78pugzpdwft0v4v.pdf",
  },
  "icc-women-test-5d-2026-10": {
    id: "icc-women-test-5d-2026-10", title: "ICC women's five-day Test", format: "Test", category: "women", formatLimit: null,
    chaseMinimum: 0, scheduledDays: 5, superOvers: false, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/hbwwi78pugzpdwft0v4v.pdf",
  },
  "icc-women-odi-2026-10": {
    id: "icc-women-odi-2026-10", title: "ICC women's ODI", format: "ODI", category: "women", formatLimit: 300,
    chaseMinimum: 120, scheduledDays: 1, superOvers: true, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/qunpw1kfh3ibxlz58jlw.pdf",
  },
  "icc-women-t20i-2026-10": {
    id: "icc-women-t20i-2026-10", title: "ICC women's T20I", format: "T20I", category: "women", formatLimit: 120,
    chaseMinimum: 30, scheduledDays: 1, superOvers: true, edition: "October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/o3vhm0zw7pppoxpgopke.pdf",
  },
  "icc-wtc-2025-27-league-2026-10": {
    id: "icc-wtc-2025-27-league-2026-10", title: "ICC World Test Championship league", format: "Test", category: "men", formatLimit: null,
    chaseMinimum: 0, scheduledDays: 5, superOvers: false, edition: "2025–27, effective October 2026",
    source: "https://images.icc-cricket.com/image/upload/prd/jrwhpcwk8mmpv0fx3lnd.pdf",
  },
  "icc-t20-wc-2026-group": {
    id: "icc-t20-wc-2026-group", title: "ICC men's T20 World Cup group stage", format: "T20I", category: "men", formatLimit: 120,
    chaseMinimum: 30, scheduledDays: 1, superOvers: true, edition: "2026", tournament: "t20-group",
    source: "https://images.icc-cricket.com/image/upload/prd/yyt7m8uh9c1uehrbvuwb.pdf",
  },
  "icc-t20-wc-2026-semifinal": {
    id: "icc-t20-wc-2026-semifinal", title: "ICC men's T20 World Cup semi-final", format: "T20I", category: "men", formatLimit: 120,
    chaseMinimum: 60, scheduledDays: 1, superOvers: true, edition: "2026", tournament: "t20-semifinal",
    source: "https://images.icc-cricket.com/image/upload/prd/yyt7m8uh9c1uehrbvuwb.pdf",
  },
  "icc-t20-wc-2026-final": {
    id: "icc-t20-wc-2026-final", title: "ICC men's T20 World Cup final", format: "T20I", category: "men", formatLimit: 120,
    chaseMinimum: 60, scheduledDays: 1, superOvers: true, edition: "2026", tournament: "t20-final",
    source: "https://images.icc-cricket.com/image/upload/prd/yyt7m8uh9c1uehrbvuwb.pdf",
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
