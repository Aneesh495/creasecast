import type { Format } from "./profiles.js";

export interface FieldingPhase {
  name: string;
  maxOutside: number;
  endsAt: number;
}

export function fieldingPhase(format: Format, allocatedBalls: number | null, played: number): FieldingPhase | null {
  if (allocatedBalls === null || played >= allocatedBalls) return null;
  const allocation = allocatedBalls / 6;
  if (!Number.isInteger(allocation)) return null;
  if (format === "ODI" && allocation >= 20 && allocation <= 50) {
    // Clause 28.7.2.3 columns increase at 22/27/... and 24/29/... respectively.
    const first = Math.floor((allocation + 3) / 5) * 6;
    const middleEnd = allocatedBalls - Math.floor((allocation + 1) / 5) * 6;
    if (played < first) return { name: "Powerplay 1", maxOutside: 2, endsAt: first };
    if (played < middleEnd) return { name: "Powerplay 2", maxOutside: 4, endsAt: middleEnd };
    return { name: "Powerplay 3", maxOutside: 5, endsAt: allocatedBalls };
  }
  if (format === "T20I" && allocation >= 5 && allocation <= 20) {
    const first = Math.floor((allocation * 9 + 2) / 5);
    if (played < first) return { name: "Powerplay", maxOutside: 2, endsAt: first };
    return { name: "Post-powerplay", maxOutside: 5, endsAt: allocatedBalls };
  }
  return null;
}
