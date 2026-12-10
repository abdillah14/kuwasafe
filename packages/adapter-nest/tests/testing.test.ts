import 'reflect-metadata';
import {
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Post,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { configureMocking } from '@kuwasafe/mocking';
import {
  createMockArgumentsHost,
  createMockCallHandler,
  createMockExecutionContext,
  createTestApp,
  mockProvider,
} from '../src/testing';

beforeAll(() => configureMocking(vi));

@Injectable()
class GreetingService {
  greet(name: string): string {
    return `Hello ${name}`;
  }
}

class TokenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return (
      context.switchToHttp().getRequest<{ headers: Record<string, string> }>().headers[
        'x-token'
      ] === 'ok'
    );
  }
}

@Controller('greetings')
class GreetingController {
  constructor(@Inject(GreetingService) private readonly service: GreetingService) {}

  @Get(':name')
  get(): string {
    return this.service.greet('world');
  }

  @Post()
  @UseGuards(TokenGuard)
  create(@Body() body: { name: string }): { ok: boolean; name: string } {
    return { ok: true, name: body.name };
  }
}

describe('createMockExecutionContext', () => {
  it('exposes the request, response, handler and controller class', () => {
    const handler = (): void => {};
    class Ctrl {}
    const context = createMockExecutionContext({
      headers: { 'x-token': 'ok' },
      user: { id: 1 },
      handler,
      controller: Ctrl,
    });
    expect(context.getType()).toBe('http');
    expect(context.switchToHttp().getRequest()).toBe(context.request);
    expect(context.switchToHttp().getResponse()).toBe(context.response);
    expect(context.request.user).toEqual({ id: 1 });
    expect(context.getHandler()).toBe(handler);
    expect(context.getClass()).toBe(Ctrl);
    expect(context.getArgs()[0]).toBe(context.request);
    expect(context.getArgByIndex(1)).toBe(context.response);
  });

  it('lets a guard be tested directly', () => {
    const guard = new TokenGuard();
    expect(guard.canActivate(createMockExecutionContext({ headers: { 'x-token': 'ok' } }))).toBe(
      true,
    );
    expect(guard.canActivate(createMockExecutionContext({ headers: {} }))).toBe(false);
  });

  it('uses default handler and class and rejects non-HTTP contexts clearly', () => {
    const context = createMockExecutionContext();
    expect(typeof context.getHandler()).toBe('function');
    expect(typeof context.getClass()).toBe('function');
    expect(() => context.switchToRpc()).toThrow(/only supports HTTP/);
    expect(() => context.switchToWs()).toThrow(/WebSocket/);
  });
});

describe('createMockArgumentsHost', () => {
  it('returns the host with its request and response for exception filters', () => {
    const { host, request: req, response } = createMockArgumentsHost({ url: '/x' });
    expect(host.switchToHttp().getRequest()).toBe(req);
    expect(host.switchToHttp().getResponse()).toBe(response);
  });
});

describe('createMockCallHandler', () => {
  it('emits the value and records the call', async () => {
    const handler = createMockCallHandler({ data: 1 });
    const value = await new Promise((resolve) => handler.handle().subscribe(resolve));
    expect(value).toEqual({ data: 1 });
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });

  it('supports a factory value', async () => {
    const handler = createMockCallHandler(() => 'fresh');
    expect(await new Promise((resolve) => handler.handle().subscribe(resolve))).toBe('fresh');
  });
});

describe('mockProvider / createTestApp', () => {
  it('creates a provider override with the given implementations', () => {
    const provider = mockProvider(GreetingService, { greet: () => 'mocked' });
    expect(provider.provide).toBe(GreetingService);
    expect((provider.useValue as GreetingService).greet('x')).toBe('mocked');
  });

  it('boots a real Nest application with overridden providers', async () => {
    const testApp = await createTestApp(
      { controllers: [GreetingController], providers: [GreetingService] },
      { overrides: [mockProvider(GreetingService, { greet: () => 'mocked hello' })] },
    );
    try {
      const response = await request(testApp.server).get('/greetings/anyone');
      expect(response.status).toBe(200);
      expect(response.text).toBe('mocked hello');
    } finally {
      await testApp.close();
    }
  });

  it('applies guards and the configure hook', async () => {
    const configure = vi.fn();
    const testApp = await createTestApp(
      { controllers: [GreetingController], providers: [GreetingService] },
      { configure },
    );
    try {
      expect(configure).toHaveBeenCalledOnce();
      await request(testApp.server).post('/greetings').send({ name: 'a' }).expect(403);
      const ok = await request(testApp.server)
        .post('/greetings')
        .set('x-token', 'ok')
        .send({ name: 'a' });
      expect(ok.status).toBe(201);
      expect(ok.body).toEqual({ ok: true, name: 'a' });
    } finally {
      await testApp.close();
    }
  });
});
