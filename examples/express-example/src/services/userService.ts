export interface User {
  id: number;
  name: string;
  email: string;
}

export class UserService {
  private users = new Map<number, User>();
  private nextId = 1;

  list(): User[] {
    return [...this.users.values()];
  }

  get(id: number): User | undefined {
    return this.users.get(id);
  }

  create(input: { name: string; email: string }): User {
    if (!input.email.includes('@')) {
      throw new Error('Invalid email address');
    }
    const user: User = { id: this.nextId++, ...input };
    this.users.set(user.id, user);
    return user;
  }

  remove(id: number): boolean {
    return this.users.delete(id);
  }
}
