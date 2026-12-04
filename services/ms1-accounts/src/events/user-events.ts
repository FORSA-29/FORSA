import { eventBus } from '../services/event-bus';

export interface UserRegisteredPayload {
  userId: string;
  email: string | null;
  role: 'CUSTOMER' | 'MERCHANT';
  fullName: string | null;
}

/**
 * Publie l'événement `user.registered` après la création d'un nouveau compte.
 * L'échec de publication reste non bloquant pour ne pas interrompre l'inscription.
 */
export async function publishUserRegistered(params: {
  userId: string;
  email?: string | null;
  role?: string | null;
  fullName?: string | null;
}): Promise<void> {
  const normalizedRole: 'CUSTOMER' | 'MERCHANT' =
    params.role === 'MERCHANT' ? 'MERCHANT' : 'CUSTOMER';

  const payload: UserRegisteredPayload = {
    userId: params.userId,
    email: params.email ?? null,
    role: normalizedRole,
    fullName: params.fullName ?? null,
  };

  await eventBus.publish('user.registered', payload).catch((e) => {
    console.warn('[EventBus] Erreur publish user.registered:', e?.message || e);
  });
}
