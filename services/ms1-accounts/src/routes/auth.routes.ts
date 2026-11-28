import { Router } from 'express';
import { AuthController } from '../controllers/auth.controller';
import { SocialController } from '../controllers/social.controller';
import { requireAuth } from '@forsa/common';
import { jwtService } from '../services/jwt.service';
import { startRateLimiter, verifyRateLimiter } from '../middlewares/rate-limit.middleware';

export const authRouter = Router();

const authMiddleware = requireAuth(jwtService.getPublicKey());

// ─── Authentification E-mail & Mot de passe ──────────────────────────────────
authRouter.post('/login', startRateLimiter, AuthController.login);
authRouter.post('/register', startRateLimiter, AuthController.register);

// ─── Authentification Telegram (spec §3 & §6) ─────────────────────────────────
authRouter.post('/telegram/start', startRateLimiter, AuthController.telegramStart);
authRouter.get('/telegram/challenges/:id', AuthController.telegramChallengeStatus);
authRouter.post('/telegram/verify', verifyRateLimiter, AuthController.telegramVerify);

// ─── Gestion de Session & Refresh Token (rotation & révocation) ───────────────
authRouter.post('/refresh', AuthController.refresh);
authRouter.post('/logout', AuthController.logout);
authRouter.get('/sessions', authMiddleware, AuthController.getSessions);
authRouter.delete('/sessions/:id', authMiddleware, AuthController.revokeSession);

// ─── Changement de Mode (spec §6 & §7) ────────────────────────────────────────
authRouter.post('/switch-mode', authMiddleware, AuthController.switchMode);

// ─── Vérification de l'E-mail (Lot E1) ─────────────────────────────────────────
authRouter.post('/email/verify', authMiddleware, AuthController.verifyEmail);
authRouter.post('/email/resend', authMiddleware, AuthController.resendEmail);

// ─── Récupération de Compte par E-mail (Lot E1) ───────────────────────────────
authRouter.post('/recovery/start', AuthController.recoveryStart);
authRouter.post('/recovery/verify', AuthController.recoveryVerify);
authRouter.post('/recovery/rebind-phone/start', AuthController.recoveryRebindPhoneStart);

// ─── Clé Publique & JWKS (Validation inter-services sans appel réseau) ────────
authRouter.get('/public-key', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.status(200).send(jwtService.getPublicKey());
});

authRouter.get('/jwks', (_req, res) => {
  res.status(200).json(jwtService.getJwks());
});

// OAuth social (conservé en interne sans être exposé dans l'UI)
authRouter.post('/google', SocialController.google);
authRouter.post('/apple', SocialController.apple);
