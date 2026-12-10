import type { NextFunction, Request, Response } from 'express';

export function requireApiKey(expectedKey: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.headers['x-api-key'] !== expectedKey) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  };
}

export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction): void {
  res.status(500).json({ error: err.message });
}
