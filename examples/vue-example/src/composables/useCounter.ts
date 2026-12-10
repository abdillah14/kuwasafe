import { computed, ref } from 'vue';

export function useCounter(initial = 0) {
  const count = ref(initial);
  const double = computed(() => count.value * 2);
  const increment = () => {
    count.value += 1;
  };
  const reset = () => {
    count.value = initial;
  };
  return { count, double, increment, reset };
}
