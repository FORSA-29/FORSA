import { RabbitMQClient, EventEnvelope, logger } from '@forsa/common';
import { config } from '../config/env';

class Ms4RabbitMQService {
  private client: RabbitMQClient | null = null;
  private connected = false;

  public async connect(): Promise<void> {
    if (this.connected && this.client) return;
    const client = new RabbitMQClient(config.rabbitmqUrl, config.serviceName);
    await client.connect();
    this.client = client;
    this.connected = true;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public async publish<T>(routingKey: string, payload: T): Promise<void> {
    if (!this.client || !this.connected) {
      logger.warn(`[MS4-RabbitMQ] Broker non connecté — événement ignoré: ${routingKey}`);
      return;
    }
    await this.client.publish<T>(routingKey, payload);
  }

  public async subscribeWithRetry<T>(
    routingKeys: string[],
    handler: (event: EventEnvelope<T>) => Promise<void>,
    queueName: string,
    maxAttempts = 3
  ): Promise<void> {
    if (!this.client || !this.connected) {
      throw new Error('RabbitMQ client not connected');
    }

    await this.client.subscribe<T>(
      routingKeys,
      async (event) => {
        let lastError: unknown;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            await handler(event);
            return;
          } catch (err) {
            lastError = err;
            logger.warn(
              `[MS4-RabbitMQ] Tentative ${attempt}/${maxAttempts} échouée pour ${event.type} (${event.eventId})`
            );
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, attempt * 250));
            }
          }
        }
        throw lastError;
      },
      queueName
    );
  }

  public async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
      this.connected = false;
    }
  }
}

export const rabbitMQService = new Ms4RabbitMQService();

export async function publishTrustEvent<T>(routingKey: string, payload: T): Promise<void> {
  try {
    await rabbitMQService.publish(routingKey, payload);
  } catch (err: any) {
    logger.error(`[MS4-RabbitMQ] Erreur lors de la publication ${routingKey}:`, err?.message || err);
  }
}
