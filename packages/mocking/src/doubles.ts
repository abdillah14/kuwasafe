import { createFn, type MockFunction } from './runner.js';

export type AutoMock<T> = {
  [K in keyof T]: T[K] extends (...args: any[]) => any ? T[K] & MockFunction : T[K];
} & Record<string, any>;

/**
 * Creates an object whose every property is a spy, created lazily on first access. Use it for
 * collaborators whose methods you do not want to enumerate (repositories, API clients, services).
 *
 * ```ts
 * const users = createAutoMock<UserRepository>();
 * users.findById.mockResolvedValue({ id: 1 });
 * ```
 *
 * Explicit `overrides` are returned as-is. Promise detection (`then`) is intentionally not
 * mocked, so awaiting the mock itself is safe.
 */
export function createAutoMock<T extends object = Record<string, unknown>>(
  overrides: Partial<T> = {},
): AutoMock<T> {
  const spies = new Map<PropertyKey, MockFunction>();
  const target = { ...overrides } as Record<PropertyKey, unknown>;
  return new Proxy(target, {
    get(object, property) {
      if (property in object) return object[property];
      if (
        property === 'then' ||
        typeof property === 'symbol' ||
        property === 'toJSON' ||
        property === 'asymmetricMatch'
      )
        return undefined;
      let spy = spies.get(property);
      if (!spy) {
        spy = createFn();
        spies.set(property, spy);
      }
      return spy;
    },
    has: (object, property) => property in object || spies.has(property),
  }) as AutoMock<T>;
}

export type MockRepository<M extends string> = Record<M, MockFunction> & {
  /** Resets every method's calls and implementations. */
  resetAll(): void;
};

/**
 * Database/ORM integration point: a repository double with exactly the methods you list.
 * It works for TypeORM, Prisma delegates, Mongoose models, Knex wrappers or hand-written repositories.
 *
 * ```ts
 * const repo = createMockRepository(['find', 'findOne', 'save']);
 * repo.findOne.mockResolvedValue({ id: 1 });
 * ```
 */
export function createMockRepository<M extends string>(methods: readonly M[]): MockRepository<M> {
  const repository = {} as Record<string, MockFunction>;
  for (const method of methods) repository[method] = createFn();
  Object.defineProperty(repository, 'resetAll', {
    enumerable: false,
    value: () => {
      for (const method of methods) (repository[method] as MockFunction).mockReset();
    },
  });
  return repository as MockRepository<M>;
}

/**
 * A double for an external service client (payment gateway, mailer, queue...). Each configured
 * method resolves with its default value unless you override it.
 */
export function createServiceMock<M extends string>(
  defaults: Record<M, unknown>,
): Record<M, MockFunction> {
  const service = {} as Record<string, MockFunction>;
  for (const [method, value] of Object.entries(defaults))
    service[method] = createFn().mockResolvedValue(value);
  return service as Record<M, MockFunction>;
}
