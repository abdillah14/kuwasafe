import { describe, expect, it } from 'vitest';
import { expressAdapter, extractRoutes, handlerKindOf } from '@kuwasafe/adapter-express';
import { nestAdapter } from '@kuwasafe/adapter-nest';
import { nextAdapter, routeFromFilePath } from '@kuwasafe/adapter-next';
import { nodeAdapter } from '@kuwasafe/adapter-node';
import { reactAdapter } from '@kuwasafe/adapter-react';
import { vueAdapter } from '@kuwasafe/adapter-vue';
import { analyzeSource } from '@kuwasafe/generator';
import { planFor } from '../helpers/plan.js';

describe('node adapter generation', () => {
  it('generates tests for functions and classes and flags todo items', () => {
    const { code, plan } = planFor(
      nodeAdapter,
      'src/math.ts',
      `
      export function add(a: number, b: number): number { return a + b; }
      export function divide(a: number, b: number): number {
        if (b === 0) throw new Error('division by zero');
        return a / b;
      }
      export class Counter {
        private n = 0;
        increment(by: number = 1): number { this.n += by; return this.n; }
      }
      `,
    );
    expect(plan?.adapterId).toBe('node');
    expect(code).toMatch(/import \{ add, divide, Counter \} from '\.\.\/math';/);
    expect(code).toContain("describe('add'");
    expect(code).toContain('typeof result');
    // The guard `b === 0` is solved: the generator derives an input that reaches the throw.
    expect(code).toContain(`it('divide() throws Error ("division by zero") when b === 0', () => {`);
    expect(code).toContain("expect(() => divide(2, 0)).toThrow('division by zero');");
    expect(code).not.toContain("it.todo('divide() throws");
    expect(code).toContain('new Counter()');
  });

  it('never calls functions that perform network, file or process side effects', () => {
    const { code } = planFor(
      nodeAdapter,
      'src/io.ts',
      `
      import { writeFileSync } from 'node:fs';
      export async function getJson(url: string, fetcher: typeof fetch = fetch): Promise<unknown> {
        const response = await fetcher(url);
        if (!response.ok) throw new Error('failed');
        return response.json();
      }
      export class Store {
        save(path: string): void { writeFileSync(path, 'x'); }
        size(): number { return 1; }
      }
      `,
    );
    expect(code).not.toMatch(/(?:await |= )getJson\(/);
    expect(code).not.toContain('instance.save(');
    expect(code).toContain(
      "it.todo('getJson() with realistic input and a mocked network dependency');",
    );
    expect(code).toContain(
      "it.todo('Store#save() with realistic input and a mocked filesystem dependency');",
    );
    expect(code).toContain('mockFetch');
    expect(code).toContain('instance.size()');
  });

  it('does not assert that a state-dependent method that can throw "completes without throwing"', () => {
    const { code } = planFor(
      nodeAdapter,
      'src/stack.js',
      `
      export class Stack {
        #items = [];
        pop() {
          if (this.#items.length === 0) throw new Error('Stack is empty');
          return this.#items.pop();
        }
        size() { return this.#items.length; }
      }
      `,
    );
    expect(code).not.toContain('instance.pop()');
    expect(code).toContain("it.todo('Stack#pop() with realistic input');");
  });

  it('returns undefined when nothing is exported', () => {
    expect(planFor(nodeAdapter, 'src/none.ts', 'const x = 1;').plan).toBeUndefined();
  });

  it('generates CommonJS-friendly output for JavaScript sources', () => {
    const { code } = planFor(nodeAdapter, 'src/util.js', 'exports.slug = (s) => s.toLowerCase();', {
      runner: 'jest',
      typescript: false,
    });
    expect(code).toContain('slug');
    expect(code).not.toContain("from 'vitest'");
  });
});

describe('react adapter generation', () => {
  it('generates render tests for function components', () => {
    const { code } = planFor(
      reactAdapter,
      'src/Button.tsx',
      `
      import React from 'react';
      export interface ButtonProps { label: string; onClick?: () => void }
      export function Button({ label, onClick }: ButtonProps) {
        return <button onClick={onClick}>{label}</button>;
      }
      `,
    );
    expect(code).toContain('@testing-library/react');
    expect(code).toContain('render(');
    expect(code).toContain('label: ');
    expect(code).toMatch(/it\.todo\(/);
  });

  it('generates renderHook tests for hooks', () => {
    const { code } = planFor(
      reactAdapter,
      'src/useCounter.ts',
      `
      import { useState } from 'react';
      export function useCounter(initial: number = 0) {
        const [count, setCount] = useState(initial);
        return { count, increment: () => setCount(count + 1) };
      }
      `,
    );
    expect(code).toContain('renderHook');
    expect(code).toContain('unmount');
  });
});

describe('vue adapter generation', () => {
  it('generates mount tests for single file components', () => {
    const { code } = planFor(
      vueAdapter,
      'src/Card.vue',
      `<script setup lang="ts">
const props = defineProps<{ title: string }>();
defineEmits<{ (e: 'close'): void }>();
</script>
<template><div>{{ props.title }}<slot /></div></template>`,
    );
    expect(code).toContain('@vue/test-utils');
    expect(code).toContain('mount(');
    expect(code).toContain('title');
    expect(code).toContain('it.todo(');
  });

  it('installs Pinia and a router when a component needs them to mount', () => {
    const { code } = planFor(
      vueAdapter,
      'src/Todos.vue',
      `<script setup lang="ts">
import { useTodosStore } from './stores/todos';
import { useRoute } from 'vue-router';
defineProps<{ title: string }>();
const store = useTodosStore();
const route = useRoute();
</script>
<template><h2>{{ title }} {{ route.path }} {{ store.items.length }}</h2></template>`,
    );
    expect(code).toContain("import { createPinia } from 'pinia'");
    expect(code).toContain("import { createRouter, createMemoryHistory } from 'vue-router'");
    expect(code).toMatch(/global: \{ plugins: \[createPinia\(\), createRouter\(/);
    expect(code).toContain('REVIEW: Sample props');
  });

  it('does not install plugins for components that do not use them', () => {
    const { code } = planFor(
      vueAdapter,
      'src/Plain.vue',
      `<script setup lang="ts">defineProps<{ label: string }>();</script><template><b>{{ label }}</b></template>`,
    );
    expect(code).not.toContain('createPinia');
    expect(code).not.toContain('global:');
  });

  it('generates tests for composables', () => {
    const { code } = planFor(
      vueAdapter,
      'src/useToggle.ts',
      `
      import { ref } from 'vue';
      export function useToggle(initial = false) {
        const state = ref(initial);
        return { state, toggle: () => (state.value = !state.value) };
      }
      `,
    );
    expect(code).toContain('withSetup');
  });
});

describe('next adapter generation', () => {
  it('maps file paths to routes', () => {
    expect(routeFromFilePath('app/api/users/[id]/route.ts')).toEqual({
      urlPath: '/api/users/1',
      params: { id: '1' },
    });
    expect(routeFromFilePath('src/app/api/health/route.ts')).toEqual({
      urlPath: '/api/health',
      params: {},
    });
  });

  it('generates route handler tests in the node environment', () => {
    const { code, plan } = planFor(
      nextAdapter,
      'app/api/users/[id]/route.ts',
      `
      export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
        const { id } = await context.params;
        return Response.json({ id });
      }
      export async function POST(request: Request) {
        const body = await request.json();
        return Response.json(body, { status: 201 });
      }
      `,
    );
    expect(plan?.environment).toBe('node');
    expect(code).toContain('@vitest-environment node');
    expect(code).toContain('GET');
    expect(code).toContain('POST');
    expect(code).toContain('new NextRequest(');
    expect(code).toContain("createRouteContext({ id: '1' })");
  });

  it('generates tests for server actions', () => {
    const { code } = planFor(
      nextAdapter,
      'app/actions.ts',
      `
      'use server';
      import { revalidatePath } from 'next/cache';
      export async function saveName(name: string) {
        revalidatePath('/');
        return name;
      }
      `,
    );
    expect(code).toContain('next/cache');
    expect(code).toContain('saveName');
  });

  it('delegates client components to the React planner', () => {
    const { code } = planFor(
      nextAdapter,
      'src/components/Counter.tsx',
      `
      'use client';
      import { useState } from 'react';
      export function Counter() { const [n] = useState(0); return <span>{n}</span>; }
      `,
    );
    expect(code).toContain('@testing-library/react');
  });
});

describe('nest adapter generation', () => {
  const service = `
    import { Injectable, NotFoundException } from '@nestjs/common';
    import { InjectRepository } from '@nestjs/typeorm';
    import { Repository } from 'typeorm';
    import { User } from './user.entity';
    import { Mailer } from './mailer';

    @Injectable()
    export class UsersService {
      constructor(
        @InjectRepository(User) private readonly userRepository: Repository<User>,
        private readonly mailer: Mailer,
      ) {}

      async findOne(id: number) {
        const user = await this.userRepository.findOne({ where: { id } });
        if (!user) throw new NotFoundException();
        return user;
      }
    }
  `;

  it('generates dependency-injection tests with auto-mocked providers', () => {
    const { code } = planFor(nestAdapter, 'src/users/users.service.ts', service);
    expect(code).toContain('Test.createTestingModule');
    expect(code).toContain('getRepositoryToken(User)');
    expect(code).toContain("from '@nestjs/typeorm'");
    expect(code).toContain("from '../user.entity'");
    expect(code).toContain('provide: Mailer');
    expect(code).toContain('createAutoMock()');
    expect(code).toContain('beforeEach(async () => {');
    expect(code).toContain('expect(userRepository.findOne).toHaveBeenCalled()');
    expect(code).toMatch(/it\.todo\('findOne\(\) throws/);
  });

  it('generates controller tests listing routes', () => {
    const { code } = planFor(
      nestAdapter,
      'src/users/users.controller.ts',
      `
      import { Controller, Get, Param, Post, Body } from '@nestjs/common';
      import { UsersService } from './users.service';
      @Controller('users')
      export class UsersController {
        constructor(private readonly usersService: UsersService) {}
        @Get(':id') findOne(@Param('id') id: string) { return this.usersService.findOne(+id); }
        @Post() create(@Body() dto: CreateUserDto) { return this.usersService.create(dto); }
      }
      `,
    );
    expect(code).toContain('controllers: [UsersController]');
    expect(code).toContain('GET /users/:id');
    expect(code).toContain('POST /users');
    expect(code).toContain('{} as never');
    expect(code).toContain('expect(usersService.findOne).toHaveBeenCalled()');
  });

  it('generates guard, interceptor, pipe and filter contract tests', () => {
    const guard = planFor(
      nestAdapter,
      'src/auth.guard.ts',
      `import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
       @Injectable() export class AuthGuard implements CanActivate { canActivate(context: ExecutionContext) { return true; } }`,
    );
    expect(guard.code).toContain('createMockExecutionContext');
    expect(guard.code).toContain('HttpException');

    const interceptor = planFor(
      nestAdapter,
      'src/log.interceptor.ts',
      `import { Injectable, NestInterceptor } from '@nestjs/common';
       @Injectable() export class LogInterceptor implements NestInterceptor { intercept(context, next) { return next.handle(); } }`,
    );
    expect(interceptor.code).toContain('createMockCallHandler');
    expect(interceptor.code).toContain('lastValueFrom');

    const pipe = planFor(
      nestAdapter,
      'src/trim.pipe.ts',
      `import { Injectable, PipeTransform } from '@nestjs/common';
       @Injectable() export class TrimPipe implements PipeTransform { transform(value) { return String(value).trim(); } }`,
    );
    expect(pipe.code).toContain('.transform(');

    const filter = planFor(
      nestAdapter,
      'src/all.filter.ts',
      `import { Catch, ExceptionFilter } from '@nestjs/common';
       @Catch() export class AllFilter implements ExceptionFilter { catch(exception, host) {} }`,
    );
    expect(filter.code).toContain('createMockArgumentsHost');
  });

  it('leaves modules and unresolved providers as todo items', () => {
    const module = planFor(
      nestAdapter,
      'src/app.module.ts',
      `import { Module } from '@nestjs/common'; @Module({}) export class AppModule {}`,
    );
    expect(module.code).toContain("it.todo('compiles with its providers')");
    const unresolved = planFor(
      nestAdapter,
      'src/x.service.ts',
      `import { Injectable } from '@nestjs/common'; @Injectable() export class X { constructor(private readonly url: string) {} }`,
    );
    expect(unresolved.code).toContain('can be created through dependency injection (url)');
  });
});

describe('express adapter generation', () => {
  it('classifies handlers by signature', () => {
    const module = analyzeSource(
      '/p/a.js',
      'a.js',
      'export function h(req, res) {} export function m(req, res, next) {} export function e(err, req, res, next) {} export function other(a, b) {}',
    );
    const kinds = module.exports.map((e) =>
      e.kind === 'function' ? handlerKindOf(e.info) : undefined,
    );
    expect(kinds).toEqual(['handler', 'middleware', 'error', undefined]);
  });

  it('extracts literal routes', () => {
    expect(
      extractRoutes(
        `app.get('/a', h); router.post("/b/:id", h); app.use('/x', y); router.get(path, h);`,
      ),
    ).toEqual([
      { method: 'get', path: '/a' },
      { method: 'post', path: '/b/:id' },
    ]);
  });

  it('generates middleware, handler and route tests', () => {
    const middleware = planFor(
      expressAdapter,
      'src/auth.js',
      `export function auth(req, res, next) { if (!req.headers.authorization) return res.status(401).end(); next(); }`,
    );
    expect(middleware.code).toContain('createMockRequest');
    expect(middleware.code).toContain('next.mock.calls.length > 0 || res.isEnded()');

    const handler = planFor(
      expressAdapter,
      'src/users.js',
      `export function createUser(req, res) { const { email } = req.body; res.status(201).json({ email }); }`,
    );
    expect(handler.code).toContain('body: { email:');
    expect(handler.code).toContain('res.isEnded()');

    const app = planFor(
      expressAdapter,
      'src/app.js',
      `import express from 'express';
       export const app = express();
       app.get('/health', (req, res) => res.json({ ok: true }));
       app.post('/items/:id', (req, res) => res.sendStatus(204));`,
    );
    expect(app.code).toContain("import request from 'supertest'");
    expect(app.code).toContain("request(app).get('/health')");
    expect(app.code).toContain("request(app).post('/items/1').send({})");
    expect(app.code).toContain('toBeLessThan(500)');
  });

  it('mounts routers on a fresh express app', () => {
    const { code } = planFor(
      expressAdapter,
      'src/router.js',
      `import { Router } from 'express'; export const router = Router(); router.get('/ping', (req, res) => res.send('pong'));`,
    );
    expect(code).toContain('app.use(router)');
    expect(code).toContain("import express from 'express'");
  });
});
