import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const gateway = process.env.VITE_API_GATEWAY;
const ms1Target = gateway || process.env.VITE_MS1_URL || 'http://localhost:3001';
const ms2Target = gateway || process.env.VITE_MS2_URL || 'http://localhost:3002';
const ms3Target = gateway || process.env.VITE_MS3_URL || 'http://localhost:3003';
const ms4Target = gateway || process.env.VITE_MS4_URL || 'http://localhost:3004';
const ms5Target = gateway || process.env.VITE_MS5_URL || 'http://localhost:3005';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '::',
    port: 5173,
    proxy: {
      // MS2 — Catalogue & Offres
      '/api/offers': { target: ms2Target, changeOrigin: true },
      '/api/categories': { target: ms2Target, changeOrigin: true },
      '/api/merchant': { target: ms2Target, changeOrigin: true },
      '/api/catalogue': { target: ms2Target, changeOrigin: true },
      '/media': { target: ms2Target, changeOrigin: true },
      // MS3 — Réservations
      '/api/reservations': { target: ms3Target, changeOrigin: true },
      // MS4 — Trust, Avis, Signalements & Admin
      '/api/reviews': { target: ms4Target, changeOrigin: true },
      '/api/reports': { target: ms4Target, changeOrigin: true },
      '/api/trust': { target: ms4Target, changeOrigin: true },
      '/api/admin': { target: ms4Target, changeOrigin: true },
      // MS5 — Notifications
      '/api/notifications': { target: ms5Target, changeOrigin: true },
      // MS1 — Accounts, Auth & Shops (socle par défaut)
      '/api': { target: ms1Target, changeOrigin: true },
    },
  },
});
