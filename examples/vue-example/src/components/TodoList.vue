<script setup lang="ts">
import { computed, ref } from 'vue';
import { useTodosStore } from '../stores/todos';

defineProps<{ title: string }>();

const store = useTodosStore();
const draft = ref('');
const remaining = computed(() => store.items.filter((item) => !item.done).length);

function add() {
  if (draft.value.trim()) {
    store.add(draft.value.trim());
    draft.value = '';
  }
}
</script>

<template>
  <section>
    <h2>{{ title }}</h2>
    <input v-model="draft" placeholder="New todo" />
    <button type="button" @click="add">Add</button>
    <ul>
      <li v-for="item in store.items" :key="item.id">{{ item.title }}</li>
    </ul>
    <p>{{ remaining }} remaining</p>
  </section>
</template>
