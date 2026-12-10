export function formatPrice(cents: number, currency: string): string {
  if (!Number.isFinite(cents)) {
    throw new Error('cents must be a finite number');
  }
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}
