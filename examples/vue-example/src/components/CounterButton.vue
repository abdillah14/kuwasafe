<script setup lang="ts">
import { ref } from 'vue';

const props = defineProps<{ label: string; initial?: number }>();
const emit = defineEmits<{ (event: 'change', value: number): void }>();

const count = ref(props.initial ?? 0);

function increment() {
  count.value += 1;
  emit('change', count.value);
}
</script>

<template>
  <button type="button" @click="increment">{{ props.label }}: {{ count }}</button>
</template>
