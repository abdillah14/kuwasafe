import type { Request, Response } from 'express';
import type { UserService } from '../services/userService.js';

export function createUserController(service: UserService) {
  return {
    list(_req: Request, res: Response): void {
      res.json(service.list());
    },

    get(req: Request, res: Response): void {
      const user = service.get(Number(req.params.id));
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.json(user);
    },

    create(req: Request, res: Response): void {
      try {
        res.status(201).json(service.create(req.body));
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    },
  };
}
