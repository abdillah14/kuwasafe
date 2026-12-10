import { celsiusToFahrenheit } from './temperature';

describe('celsiusToFahrenheit (existing hand-written test)', () => {
  it('converts the freezing point of water', () => {
    expect(celsiusToFahrenheit(0)).toBe(32);
  });
});
