import express from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { configureMocking } from '@kuwasafe/mocking';
import { runMiddleware } from '../src/testing';

beforeAll(() => configureMocking(vi));

describe('runMiddleware', () => {
  const requireAuth = (
    req: { headers: Record<string, string | undefined> },
    res: { status(code: number): { json(body: unknown): void } },
    next: (error?: unknown) => void,
  ): void => {
    if (!req.headers['authorization']) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    next();
  };

  it('reports that next() was called for an allowed request', async () => {
    const result = await runMiddleware(requireAuth as never, {
      headers: { Authorization: 'Bearer x' },
    });
    expect(result.calledNext).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.res.status).not.toHaveBeenCalled();
  });

  it('records the response for a rejected request', async () => {
    const result = await runMiddleware(requireAuth as never, {});
    expect(result.calledNext).toBe(false);
    expect(result.res.status).toHaveBeenCalledWith(401);
  });

  it('captures errors passed to next(error) from async middleware', async () => {
    const failing = async (
      _req: unknown,
      _res: unknown,
      next: (error?: unknown) => void,
    ): Promise<void> => {
      await Promise.resolve();
      next(new Error('nope'));
    };
    const result = await runMiddleware(failing as never);
    expect(result.calledNext).toBe(true);
    expect((result.error as Error).message).toBe('nope');
  });
});

describe('supertest against an express app', () => {
  it('works with the same handlers that runMiddleware tests', async () => {
    const app = express();
    app.get('/health', (_req, res) => void res.json({ ok: true }));
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });
});
