import express, { type Express } from 'express';
import { createUserController } from './controllers/userController.js';
import { errorHandler, requireApiKey } from './middleware/auth.js';
import { UserService } from './services/userService.js';

export function createApp(service = new UserService()): Express {
  const app = express();
  const users = createUserController(service);

  app.use(express.json());
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/users', users.list);
  app.get('/users/:id', users.get);
  app.post('/users', requireApiKey('secret'), users.create);
  app.use(errorHandler);

  return app;
}
