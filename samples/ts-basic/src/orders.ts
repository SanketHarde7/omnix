import { format, round } from "./utils.js";

export interface OrderItem {
  name: string;
  price: number;
  quantity: number;
}

export interface OrderSummary {
  itemCount: number;
  subtotal: number;
  discount: number;
  total: number;
  formattedTotal: string;
}

export class Cart {
  private items: OrderItem[] = [];

  addItem(item: OrderItem): void {
    this.items.push(item);
  }

  total(): number {
    let sum = 0;
    for (const item of this.items) {
      sum += item.price * item.quantity;
    }
    return round(sum, 2);
  }
}

export function applyDiscount(amount: number, discountPercent: number): number {
  const clamped = Math.max(0, Math.min(100, discountPercent));
  return round(amount * (1 - clamped / 100), 2);
}

export function legacyDiscount(amount: number): number {
  return amount * 0.9;
}

export function calculateTotal(
  cart: Cart,
  discountPercent: number,
  taxRate = 0.08,
): { subtotal: number; discount: number; total: number } {
  const subtotal = cart.total();
  const discounted = applyDiscount(subtotal, discountPercent);
  const discount = round(subtotal - discounted, 2);
  const total = round(discounted * (1 + taxRate), 2);
  return { subtotal, discount, total };
}

export function processOrder(
  items: OrderItem[],
  discountPercent: number,
  taxRate = 0.08,
): OrderSummary {
  const cart = new Cart();
  for (const item of items) {
    cart.addItem(item);
  }

  const { subtotal, discount, total } = calculateTotal(
    cart,
    discountPercent,
    taxRate,
  );
  const formattedTotal = format(total);

  return {
    itemCount: items.length,
    subtotal,
    discount,
    total,
    formattedTotal,
  };
}
