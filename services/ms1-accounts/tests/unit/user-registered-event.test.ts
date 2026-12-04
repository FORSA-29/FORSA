import request from 'supertest';
import { app } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { eventBus } from '../../src/services/event-bus';
import { verifyAuthChallenge } from '../../src/services/challenge.service';
import { createSession } from '../../src/services/session.service';
import { EmailVerificationService } from '../../src/services/email-verification.service';
import { RecoveryService } from '../../src/services/recovery.service';
import { publishUserRegistered } from '../../src/events/user-events';
import { ChallengePurpose, Role } from '@prisma/client';

jest.mock('../../src/config/prisma', () => ({
  prisma: {
    user: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    auditLog: {
      create: jest.fn().mockResolvedValue({}),
    },
  },
}));

jest.mock('../../src/services/event-bus', () => ({
  eventBus: {
    publish: jest.fn().mockResolvedValue(undefined),
    isBrokerUp: jest.fn().mockReturnValue(true),
  },
}));

jest.mock('../../src/services/session.service', () => ({
  createSession: jest.fn().mockResolvedValue({
    accessToken: 'mock-access-token',
    refreshToken: 'mock-refresh-token',
    expiresIn: 900,
  }),
  rotateRefreshToken: jest.fn(),
  revokeRefreshToken: jest.fn(),
  listUserSessions: jest.fn(),
  revokeSessionById: jest.fn(),
}));

jest.mock('../../src/services/challenge.service', () => ({
  ...jest.requireActual('../../src/services/challenge.service'),
  verifyAuthChallenge: jest.fn(),
}));

jest.mock('../../src/services/email-verification.service', () => ({
  EmailVerificationService: {
    initiateEmailVerification: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../src/services/recovery.service', () => ({
  RecoveryService: {
    checkAndApplyPendingPhone: jest.fn().mockResolvedValue(false),
    completePhoneRecovery: jest.fn(),
  },
}));

describe('Event user.registered sur inscription MS1', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (eventBus.publish as jest.Mock).mockResolvedValue(undefined);
    (createSession as jest.Mock).mockResolvedValue({
      accessToken: 'mock-access-token',
      refreshToken: 'mock-refresh-token',
      expiresIn: 900,
    });
  });

  it('POST /api/auth/register publie user.registered avec { userId, email, role, fullName } pour un client', async () => {
    (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.user.create as jest.Mock).mockResolvedValue({
      id: 'usr-reg-1',
      email: 'karim@forsa.dz',
      fullName: 'Karim Benali',
      phoneE164: null,
      roles: [Role.CUSTOMER],
      activeMode: 'customer',
      status: 'ACTIVE',
      avatarUrl: null,
      shop: null,
      preferences: { searchRadiusKm: 10, pushEnabled: true, telegramNotifications: false },
    });

    const res = await request(app).post('/api/auth/register').send({
      email: 'Karim@forsa.dz',
      password: 'Password123!',
      fullName: 'Karim Benali',
    });

    expect(res.status).toBe(201);
    expect(eventBus.publish).toHaveBeenCalledWith('user.registered', {
      userId: 'usr-reg-1',
      email: 'karim@forsa.dz',
      role: 'CUSTOMER',
      fullName: 'Karim Benali',
    });
  });

  it('POST /api/auth/register publie user.registered avec role MERCHANT et reste non bloquant si le bus échoue', async () => {
    (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.user.create as jest.Mock).mockResolvedValue({
      id: 'usr-reg-2',
      email: 'boulangerie@forsa.dz',
      fullName: 'Amina Trader',
      phoneE164: null,
      roles: [Role.CUSTOMER, Role.MERCHANT],
      activeMode: 'merchant',
      status: 'ACTIVE',
      avatarUrl: null,
      shop: null,
      preferences: { searchRadiusKm: 10, pushEnabled: true, telegramNotifications: false },
    });
    (eventBus.publish as jest.Mock).mockRejectedValueOnce(new Error('BROKER_UNAVAILABLE'));

    const res = await request(app).post('/api/auth/register').send({
      email: 'boulangerie@forsa.dz',
      password: 'Password123!',
      fullName: 'Amina Trader',
      role: 'MERCHANT',
    });

    expect(res.status).toBe(201);
    expect(eventBus.publish).toHaveBeenCalledWith('user.registered', {
      userId: 'usr-reg-2',
      email: 'boulangerie@forsa.dz',
      role: 'MERCHANT',
      fullName: 'Amina Trader',
    });
  });

  it('POST /api/auth/telegram/verify publie user.registered lors de la création d un nouveau compte', async () => {
    (verifyAuthChallenge as jest.Mock).mockResolvedValue({
      success: true,
      challenge: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        phone: '+213555123456',
        purpose: ChallengePurpose.LOGIN,
        userId: null,
      },
    });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.user.create as jest.Mock).mockResolvedValue({
      id: 'usr-tg-1',
      email: 'tgclient@forsa.dz',
      fullName: null,
      phoneE164: '+213555123456',
      roles: [Role.CUSTOMER],
      activeMode: 'customer',
      status: 'ACTIVE',
      emailVerifiedAt: null,
      avatarUrl: null,
      shop: null,
      preferences: { searchRadiusKm: 10, pushEnabled: true, telegramNotifications: true },
    });

    const res = await request(app).post('/api/auth/telegram/verify').send({
      challengeId: '550e8400-e29b-41d4-a716-446655440000',
      code: '123456',
      email: 'tgclient@forsa.dz',
    });

    expect(res.status).toBe(200);
    expect(EmailVerificationService.initiateEmailVerification).toHaveBeenCalledWith(
      'usr-tg-1',
      'tgclient@forsa.dz'
    );
    expect(eventBus.publish).toHaveBeenCalledWith('user.registered', {
      userId: 'usr-tg-1',
      email: 'tgclient@forsa.dz',
      role: 'CUSTOMER',
      fullName: null,
    });
  });

  it('POST /api/auth/telegram/verify ne publie pas user.registered pour un utilisateur déjà inscrit', async () => {
    (verifyAuthChallenge as jest.Mock).mockResolvedValue({
      success: true,
      challenge: {
        id: '550e8400-e29b-41d4-a716-446655440001',
        phone: '+213555999888',
        purpose: ChallengePurpose.LOGIN,
        userId: 'usr-existing-1',
      },
    });
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'usr-existing-1',
      email: 'existing@forsa.dz',
      fullName: 'Existing User',
      phoneE164: '+213555999888',
      roles: [Role.CUSTOMER],
      activeMode: 'customer',
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      avatarUrl: null,
      shop: null,
      preferences: { searchRadiusKm: 10, pushEnabled: true, telegramNotifications: true },
    });

    const res = await request(app).post('/api/auth/telegram/verify').send({
      challengeId: '550e8400-e29b-41d4-a716-446655440001',
      code: '654321',
    });

    expect(res.status).toBe(200);
    expect(RecoveryService.checkAndApplyPendingPhone).toHaveBeenCalledWith('usr-existing-1');
    expect(eventBus.publish).not.toHaveBeenCalledWith('user.registered', expect.anything());
  });

  it('publishUserRegistered normalise les champs optionnels et le rôle', async () => {
    await publishUserRegistered({
      userId: 'usr-helper-1',
      email: undefined,
      role: 'UNKNOWN',
      fullName: undefined,
    });

    expect(eventBus.publish).toHaveBeenCalledWith('user.registered', {
      userId: 'usr-helper-1',
      email: null,
      role: 'CUSTOMER',
      fullName: null,
    });
  });
});
