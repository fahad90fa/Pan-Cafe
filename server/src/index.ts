import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { config } from './config';
import { errorMiddleware } from './errors';
import { initRealtime } from './realtime';
import { startEngine } from './services/sessionEngine';
import { authRouter, staffRouter } from './modules/auth';
import { computersRouter, agentRouter } from './modules/computers';
import { sessionsRouter } from './modules/sessions';
import { tariffsRouter } from './modules/tariffs';
import { membersRouter } from './modules/members';
import { productsRouter, ordersRouter, printJobsRouter } from './modules/pos';
import { shiftsRouter } from './modules/shifts';
import { reportsRouter } from './modules/reports';
import { settingsRouter } from './modules/settings';
import { remoteRouter } from './modules/remote';
import { auditRouter } from './modules/audit';

const app = express();

// Only trust proxy headers when explicitly configured (see config.trustProxy).
app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: config.isProd ? undefined : false }));
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());

// Global safety-net limiter, plus a strict one for credential endpoints.
app.use(
  '/api',
  rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false })
);
const strictLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts, try again later' },
});

app.get('/api/health', (_req, res) => res.json({ ok: true, name: 'pancafe-server' }));

app.use('/api/auth', strictLimiter, authRouter);
app.use('/api/agent', strictLimiter, agentRouter);
app.use('/api/staff', staffRouter);
app.use('/api/computers', computersRouter);
app.use('/api/sessions', sessionsRouter);
app.use('/api/tariffs', tariffsRouter);
app.use('/api/members', membersRouter);
app.use('/api/products', productsRouter);
app.use('/api/orders', ordersRouter);
app.use('/api/print-jobs', printJobsRouter);
app.use('/api/shifts', shiftsRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/remote', remoteRouter);
app.use('/api/audit', auditRouter);

// Serve the built dashboard in production (single-binary style deployment).
const adminDist = path.resolve(__dirname, '../../admin/dist');
if (fs.existsSync(adminDist)) {
  app.use(express.static(adminDist));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(adminDist, 'index.html'));
  });
}

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use(errorMiddleware);

const server = http.createServer(app);
initRealtime(server);
startEngine();

server.listen(config.port, () => {
  console.log(`PanCafe Pro server listening on :${config.port}`);
});
