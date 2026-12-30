export class RuleError extends Error {
  constructor(readonly code: string, detail: string) {
    super(detail);
    this.name = "RuleError";
  }
}

export function requireRule(condition: unknown, code: string, detail: string): asserts condition {
  if (!condition) throw new RuleError(code, detail);
}

export function integer(value: unknown, name: string, min = 0, max = 100_000): number {
  requireRule(typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max,
    "integer", `${name} must be a whole number from ${min} to ${max}.`);
  return value;
}

export function label(value: unknown, field: string, max = 120): string {
  requireRule(typeof value === "string" && value.trim().length > 0 && value.length <= max,
    "label", `Enter ${field} (up to ${max} characters).`);
  return value.trim();
}

export function parseOvers(input: string): number {
  const parts = /^(\d{1,5})(?:\.([0-5]))?$/.exec(input.trim());
  requireRule(parts, "overs", "Use cricket notation such as 12.4 for 12 overs and four legal balls.");
  return integer(Number(parts[1]) * 6 + Number(parts[2] ?? 0), "Legal balls", 0, 99_999);
}

export function overs(balls: number): string {
  integer(balls, "Legal balls", 0, 99_999);
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

export function other(side: 0 | 1): 0 | 1 {
  return side === 0 ? 1 : 0;
}
