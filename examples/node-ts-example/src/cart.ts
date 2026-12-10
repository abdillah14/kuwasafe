export interface CartItem {
  sku: string;
  price: number;
  quantity: number;
}

export class ShoppingCart {
  private items = new Map<string, CartItem>();

  constructor(private readonly currency: string = 'USD') {}

  add(item: CartItem): void {
    if (item.quantity <= 0) {
      throw new Error('Quantity must be positive');
    }
    const existing = this.items.get(item.sku);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      this.items.set(item.sku, { ...item });
    }
  }

  remove(sku: string): boolean {
    return this.items.delete(sku);
  }

  get count(): number {
    let total = 0;
    for (const item of this.items.values()) total += item.quantity;
    return total;
  }

  total(): number {
    let sum = 0;
    for (const item of this.items.values()) sum += item.price * item.quantity;
    return Math.round(sum * 100) / 100;
  }

  format(): string {
    return `${this.total().toFixed(2)} ${this.currency}`;
  }
}
