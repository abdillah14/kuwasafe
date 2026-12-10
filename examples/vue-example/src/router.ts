import { createMemoryHistory, createRouter } from 'vue-router';
import CounterButton from './components/CounterButton.vue';

export const routes = [
  { path: '/', name: 'home', component: CounterButton, props: { label: 'Home' } },
  { path: '/about', name: 'about', component: CounterButton, props: { label: 'About' } },
];

export function createAppRouter() {
  return createRouter({ history: createMemoryHistory(), routes });
}
