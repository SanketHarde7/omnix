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

export function printReport(summary: OrderSummary): void {
  const output = format(summary);
  console.log(output);
}
