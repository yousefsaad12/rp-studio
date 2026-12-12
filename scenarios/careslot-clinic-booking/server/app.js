import express from 'express';
import { createClock } from './clock.js';
import { errorHandler } from './middlewares/errorHandler.js';
import healthRouter from './routes/healthRoutes.js';
import clinicRouter from './routes/clinicRoutes.js';

export function createApp({ prisma, clock = createClock(), config = {} } = {}) {
  if (!prisma) throw new Error('prisma is required');
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());
  app.locals.prisma = prisma;
  app.locals.clock = clock;
  app.locals.config = config;
  app.use('/api/health', healthRouter);
  app.use('/api', clinicRouter);
  app.use(errorHandler);
  return app;
}
