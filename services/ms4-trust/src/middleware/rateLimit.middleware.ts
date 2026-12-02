import rateLimit from 'express-rate-limit';

function createTrustLimiter(maxRequests: number, message: string) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'test' ? 1000 : maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message,
          details: [],
        },
      });
    },
  });
}

export const reviewRateLimiter = createTrustLimiter(
  20,
  'Trop de tentatives de publication d’avis. Veuillez réessayer plus tard.'
);

export const reportRateLimiter = createTrustLimiter(
  10,
  'Trop de signalements envoyés. Veuillez patienter avant de réessayer.'
);
