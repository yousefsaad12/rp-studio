import express from 'express';
import { createDb, setDb } from './db.js';
import { createClock, setClock } from './clock.js';
import { errorHandler } from './middlewares/errorHandler.js';
import healthRouter from './routes/health.js';
import toolsRouter from './routes/tools.js';
import reservationsRouter from './routes/reservations.js';

export function createApp({ db = createDb(), clock = createClock(), config = {} } = {}) {
  setDb(db);
  setClock(clock);

  const app = express();
  app.locals = { db, clock, config };
  app.use(express.json());
  app.use('/api/health', healthRouter);
  app.use('/api/tools', toolsRouter);
  app.use('/api/reservations', reservationsRouter);
  app.use(errorHandler);
  return app;
}
