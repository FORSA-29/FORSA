// Shared RabbitMQ client instance for MS3.
// Isolated so that publishers and consumers can import it without creating a
// circular dependency between reservation.service and rabbitmq.service.
import { RabbitMQClient } from '@forsa/common';
import { config } from '../config/env';

export const rabbitMQ = new RabbitMQClient(config.rabbitmqUrl, 'ms3-reservations');
