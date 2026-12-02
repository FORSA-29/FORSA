import { logger } from '@forsa/common';
import { config } from './config/env';
import { createApp } from './app';
import { resolvePublicKey } from './middleware/auth.middleware';
import { consulRegistry } from './services/consul.service';
import { rabbitMQService } from './messaging/rabbitmq.service';
import { startTrustConsumers } from './messaging/handlers';

const app = createApp();

const server = app.listen(config.port, async () => {
  logger.info(
    `[MS4-Trust] Serveur démarré sur le port ${config.port} (Env: ${config.nodeEnv})`
  );

  // Pre-warm RS256 public key if MS1 is reachable
  await resolvePublicKey().catch(() => {
    logger.warn('[MS4-Trust] Clé publique MS1 non encore disponible — chargement paresseux actif.');
  });

  // Connect RabbitMQ & start consumers without crashing HTTP if broker is booting
  try {
    await rabbitMQService.connect();
    await startTrustConsumers();
  } catch (err: any) {
    logger.warn(
      `[MS4-Trust] Démarrage sans RabbitMQ (mode dégradé): ${err?.message || err}`
    );
  }

  await consulRegistry.register();
});

const gracefulShutdown = async (signal: string) => {
  logger.info(`[MS4-Trust] Signal ${signal} reçu. Fermeture propre...`);
  await consulRegistry.deregister();
  await rabbitMQService.close();
  server.close(() => {
    logger.info('[MS4-Trust] Serveur HTTP arrêté.');
    process.exit(0);
  });
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
