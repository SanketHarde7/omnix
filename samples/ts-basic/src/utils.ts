export function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function format(amount: number, currency = "USD"): string {
  const rounded = round(amount, 2);
  return `${currency} ${rounded.toFixed(2)}`;
}
