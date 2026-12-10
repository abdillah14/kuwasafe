import { defineStore } from 'pinia';

export interface TodoItem {
  id: number;
  title: string;
  done: boolean;
}

export const useTodosStore = defineStore('todos', {
  state: () => ({ items: [] as TodoItem[], nextId: 1 }),
  getters: {
    doneCount: (state) => state.items.filter((item) => item.done).length,
  },
  actions: {
    add(title: string) {
      this.items.push({ id: this.nextId++, title, done: false });
    },
    toggle(id: number) {
      const item = this.items.find((candidate) => candidate.id === id);
      if (item) item.done = !item.done;
    },
  },
});
