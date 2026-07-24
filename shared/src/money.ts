/** Money helpers — all amounts are integer minor units. */

export function formatMoney(minor: number, symbol = 'Rs'): string {
  const major = minor / 100;
  return `${symbol} ${major.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Cost of `seconds` of time at `pricePerHour` (minor units/hour), rounded up to the minute. */
export function costForSeconds(seconds: number, pricePerHour: number): number {
  const minutes = Math.ceil(seconds / 60);
  return Math.round((minutes * pricePerHour) / 60);
}

/** How many whole seconds `balance` buys at `pricePerHour`. */
export function secondsAffordable(balance: number, pricePerHour: number): number {
  if (pricePerHour <= 0) return 0;
  return Math.floor((balance * 3600) / pricePerHour);
}
