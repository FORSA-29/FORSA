import { ConsulRegistry } from '@forsa/common';
import { config } from '../config/env';

export const consulRegistry = new ConsulRegistry({
  consulUrl: `http://${config.consulHost}:${config.consulPort}`,
  serviceName: config.serviceName,
  serviceId: `${config.serviceName}-${config.port}`,
  serviceHost: config.serviceHost,
  servicePort: config.port,
  healthPath: '/health',
  traefikPathPrefixes: ['/api/reviews', '/api/reports', '/api/admin'],
});
