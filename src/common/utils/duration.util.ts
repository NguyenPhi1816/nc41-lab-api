const DURATION_REGEX = /^(\d+)\s*([smhd])$/i;

const MULTIPLIERS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

/**
 * Parses duration strings such as "15m", "30d", "1h", "3600s", or raw seconds
 * into milliseconds. Falls back to defaultMs if invalid.
 */
export function parseDurationToMs(value: string, defaultMs: number): number {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return seconds > 0 ? seconds * 1_000 : defaultMs;
  }

  const match = DURATION_REGEX.exec(trimmed);
  if (!match) {
    return defaultMs;
  }

  const amount = Number.parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  const multiplier = MULTIPLIERS[unit];

  if (!multiplier || amount <= 0) {
    return defaultMs;
  }

  return amount * multiplier;
}
