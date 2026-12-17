import type { OrderSummary } from "./orders.js";

function format(summary: OrderSummary): string {
  return [
    "=== Order Report ===",
    `Items:    ${summary.itemCount}`,
    `Subtotal: ${summary.subtotal.toFixed(2)}`,
    `Discount: -${summary.discount.toFixed(2)}`,
    `Total:    ${summary.formattedTotal}`,
  ].join("\n");
}

export function logLine(line: string): void {
  console.log(line);
}

export function printReport(summary: OrderSummary): void {
  const lines = format(summary).split("\n");
  lines.forEach(logLine);
}
