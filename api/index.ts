import dotenv from 'dotenv';
import express from 'express';
import { ensureMerchantAccountsTableStandalone } from '../src/server/dbBootstrap.ts';
import { registerRoutes } from '../src/server/routes.ts';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

let initStarted = false;
app.use('/api', (_req, _res, next) => {
  if (!initStarted) {
    initStarted = true;
    void ensureMerchantAccountsTableStandalone().catch(() => null);
  }
  next();
});

registerRoutes(app);

export default app;
