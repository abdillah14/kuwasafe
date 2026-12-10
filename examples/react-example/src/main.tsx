import { createRoot } from 'react-dom/client';
import { Counter } from './components/Counter';
import Greeting from './components/Greeting';

createRoot(document.getElementById('root')!).render(
  <>
    <Greeting name="world" />
    <Counter />
  </>,
);
