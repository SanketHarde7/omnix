import { applyDiscount, processOrder, type OrderItem } from "./orders.js";
import { printReport } from "./report.js";

function main(): void {
  const items: OrderItem[] = [
    { name: "Mechanical Keyboard", price: 120, quantity: 1 },
    { name: "USB-C Cable", price: 15.5, quantity: 2 },
  ];

  const summary = processOrder(items, 10);
  printReport(summary);
}

main();

queueMicrotask(() => {
  applyDiscount(100, 15);
});
