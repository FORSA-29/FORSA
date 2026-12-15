
import express from 'express';
import cors from 'cors';
import { loggerMiddleware, errorHandler, ConsulRegistry } from '@forsa/common';
import { config } from './config/env';
import { createReservationRouter } from './routes/reservation.routes';
import { createInternalRouter } from './routes/internal.routes';
import { ReservationService } from './services/reservation.service';
import { AuthService } from './services/auth.service';
import { initRabbitMQ } from './services/rabbitmq.service';
import { rabbitMQ } from './services/rabbitmqClient';

let expirationTimer: NodeJS.Timeout | null = null;

async function runExpiration() {
  try {
    await ReservationService.expireOverdueReservations();
  } catch (err) {
    console.error('Reservation expiration failed:', err);
  }
}

async function startServer() {
  // Retrieve MS1 public key before starting the service
  const publicKey = await AuthService.getPublicKey();

  const app = express();

  // Global middlewares
  app.use(
    cors({
      origin: config.corsOrigins
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    })
  );
  app.use(express.json());
  app.use(loggerMiddleware);

  // Root: friendly service descriptor (avoids a bare "Cannot GET /").
  app.get('/', (_req, res) => {
    res.status(200).json({
      service: 'ms3-reservations',
      status: 'UP',
      endpoints: {
        health: '/health',
        reservations: '/api/reservations',
        internal: '/internal/reservations',
      },
    });
  });

  // Health endpoint
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'UP',
      service: 'ms3-reservations',
      timestamp: new Date().toISOString(),
    });
  });

  // Mount reservation routes
  app.use('/api/reservations', createReservationRouter(publicKey));

  // Internal service-to-service routes (recovery / backfill).
  // ⚠️ Not advertised to Traefik (see traefikPathPrefixes below) — never public.
  app.use('/internal', createInternalRouter());

  // Global error handler
  app.use(errorHandler);

  // Consul registration
  const consul = new ConsulRegistry({
    consulUrl: `http://${config.consulHost}:${config.consulPort}`,
    serviceName: 'ms3-reservations',
    serviceId: `ms3-reservations-${config.port}`,
    serviceHost: config.serviceHost,
    servicePort: config.port,
    healthPath: '/health',
    traefikPathPrefixes: ['/api/reservations'],
  });

  const server = app.listen(config.port, async () => {
    console.log(`[MS3-Reservations] Server started on port ${config.port} (Env: ${config.nodeEnv})`);
    await initRabbitMQ();
    await consul.register();
    await runExpiration();
    expirationTimer = setInterval(runExpiration, 60_000);
    expirationTimer.unref();
  });

  // Graceful shutdown
  const gracefulShutdown = async (signal: string) => {
    console.log(`[MS3-Reservations] Received ${signal}, shutting down...`);
    if (expirationTimer) clearInterval(expirationTimer);
    await consul.deregister();

    await rabbitMQ.close();

    server.close(() => {
      console.log('[MS3-Reservations] HTTP server closed.');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer().catch((error) => {
  console.error('[MS3-Reservations] Startup failed:', error);
  process.exit(1);
});
