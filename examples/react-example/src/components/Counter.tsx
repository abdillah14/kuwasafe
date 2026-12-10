import { useState } from 'react';

export interface CounterProps {
  initial?: number;
  step?: number;
  onChange?: (value: number) => void;
}

export function Counter({ initial = 0, step = 1, onChange }: CounterProps) {
  const [count, setCount] = useState(initial);

  const update = (next: number) => {
    setCount(next);
    onChange?.(next);
  };

  return (
    <div>
      <p>Count: {count}</p>
      <button onClick={() => update(count + step)}>Increment</button>
      <button onClick={() => update(count - step)}>Decrement</button>
    </div>
  );
}
