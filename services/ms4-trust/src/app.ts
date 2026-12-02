import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import multer from 'multer';
import {
  ApiError,
  BadRequestError,
  errorHandler,
  loggerMiddleware,
  ForbiddenError,
} from '@forsa/common';
import { config } from './config/env';
import { reviewRouter } from './routes/review.routes';
import { reportRouter } from './routes/report.routes';
import { adminRouter } from './routes/admin.routes';
import { rabbitMQService } from './messaging/rabbitmq.service';

export function createApp(): Express {
  const app = express();

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server / curl / same-origin requests with no Origin header
        if (!origin) {
          callback(null, true);
          return;
        }
        if (
          (!config.isProduction && config.frontendOrigins.includes('*')) ||
          config.frontendOrigins.includes(origin)
        ) {
          callback(null, true);
          return;
        }
        callback(new ForbiddenError(`Origine CORS non autorisée : ${origin}`));
      },
      credentials: true,
    })
  );
  app.use(express.json());
  app.use(loggerMiddleware);

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'UP',
      service: config.serviceName,
      rabbitmqConnected: rabbitMQService.isConnected(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/reviews', reviewRouter);
  app.use('/api/reports', reportRouter);
  app.use('/api/admin', adminRouter);

  // Map Multer upload errors to structured 4xx ApiErrors before generic errorHandler
  app.use(
    (
      err: unknown,
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(
            new ApiError(
              413,
              'FILE_TOO_LARGE',
              'La taille du fichier dépasse la limite autorisée (5 Mo maximum).'
            )
          );
          return;
        }
        next(
          new BadRequestError(
            `Erreur lors du téléversement du fichier (${err.code}).`
          )
        );
        return;
      }
      next(err);
    }
  );

  app.use(errorHandler);

  return app;
}
