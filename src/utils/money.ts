/**
 * All money in this system is an integer number of minor units (paise).
 * Floating point is never used for amounts, so sums are always exact.
 */
export function formatMinor(amountMinor: number, currency = "INR"): string {
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(amountMinor);
  const major = Math.trunc(abs / 100);
  const minor = String(abs % 100).padStart(2, "0");
  return `${sign}${currency} ${major}.${minor}`;
}

export function isValidMinorAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
