import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

const parseIntEnv = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const parseFloatEnv = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? fallback : parsed;
};

export const config = {
  port: parseIntEnv(process.env.PORT, 3004),
  nodeEnv: process.env.NODE_ENV || 'development',
  serviceName: process.env.SERVICE_NAME || 'ms4-trust',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://forsa_user:forsa_secret_ms4@localhost:5435/forsa_trust?schema=public',
  ms1JwtPublicKey: (process.env.MS1_JWT_PUBLIC_KEY || '').replace(/\\n/g, '\n'),
  jwtPublicKeyPath: process.env.JWT_PUBLIC_KEY_PATH || '',
  ms1PublicKeyUrl:
    process.env.MS1_PUBLIC_KEY_URL || 'http://localhost:3001/api/auth/public-key',
  ms1BaseUrl: process.env.MS1_BASE_URL || 'http://localhost:3001',
  ms2BaseUrl: process.env.MS2_BASE_URL || 'http://localhost:3002',
  rabbitmqUrl:
    process.env.RABBITMQ_URL || 'amqp://forsa_user:forsa_password@localhost:5672',
  rabbitmqExchange: process.env.RABBITMQ_EXCHANGE || 'forsa.events',
  consulHost: process.env.CONSUL_HOST || 'localhost',
  consulPort: parseIntEnv(process.env.CONSUL_PORT, 8500),
  serviceHost: process.env.SERVICE_HOST || 'localhost',
  internalApiKey:
    process.env.INTERNAL_API_KEY || 'forsa_internal_secret_key_2026',
  uploadDir: path.resolve(process.env.UPLOAD_DIR || './uploads/reports'),
  ocrConfidenceThreshold: parseFloatEnv(process.env.OCR_CONFIDENCE_THRESHOLD, 0.7),
  reportSuspensionThreshold: parseIntEnv(
    process.env.REPORT_SUSPENSION_THRESHOLD,
    5
  ),
  corsOrigin: process.env.CORS_ORIGIN || '*',
};
