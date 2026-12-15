// Publisher for reservation lifecycle events (MS3).
// Kept in its own module to avoid a circular import with rabbitmq.service
// (consumers need ReservationService, which needs this publisher).
import { buildDeterministicEventId, EventEnvelope } from '@forsa/common';
import { rabbitMQ } from './rabbitmqClient';

type ReservationEventPayload = { reservationId?: string; [key: string]: unknown };

/**
 * Publie un événement de réservation avec un eventId **déterministe** :
 * même (type d'événement, reservationId) ⇒ même UUIDv5, ce qui permet aux
 * consumers (MS4 ProcessedEvent, etc.) de dédupliquer les republishes.
 */
export async function publishReservationEvent<T extends ReservationEventPayload>(
  routingKey: string,
  payload: T
): Promise<EventEnvelope<T>> {
  const aggregateId = payload.reservationId ?? 'unknown';
  const eventId = buildDeterministicEventId(routingKey, aggregateId);

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await rabbitMQ.publish(routingKey, payload, eventId);
    } catch (err) {
      lastError = err;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
  throw lastError;
}
