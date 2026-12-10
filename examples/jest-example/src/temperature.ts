export function celsiusToFahrenheit(celsius: number): number {
  return (celsius * 9) / 5 + 32;
}

export function fahrenheitToCelsius(fahrenheit: number): number {
  return ((fahrenheit - 32) * 5) / 9;
}

export function describeTemperature(celsius: number): string {
  if (celsius < 0) return 'freezing';
  if (celsius < 20) return 'cool';
  return 'warm';
}
