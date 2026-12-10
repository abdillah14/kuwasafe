import { useState } from 'react';

export interface Todo {
  id: number;
  title: string;
  done: boolean;
}

export interface TodoListProps {
  initialTodos?: Todo[];
}

export function TodoList({ initialTodos = [] }: TodoListProps) {
  const [todos, setTodos] = useState<Todo[]>(initialTodos);
  const [draft, setDraft] = useState('');

  const add = () => {
    if (draft.trim() === '') return;
    setTodos((items) => [...items, { id: items.length + 1, title: draft.trim(), done: false }]);
    setDraft('');
  };

  const toggle = (id: number) =>
    setTodos((items) =>
      items.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
    );

  return (
    <section>
      <input aria-label="New todo" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button onClick={add}>Add</button>
      <ul>
        {todos.map((todo) => (
          <li key={todo.id}>
            <label>
              <input type="checkbox" checked={todo.done} onChange={() => toggle(todo.id)} />
              {todo.title}
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
