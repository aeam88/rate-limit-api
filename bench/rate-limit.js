/* eslint-disable */
// Benchmark del hot path del rate limiter con k6.
//
// Uso:
//   1. Levanta la app:        npm run build && node dist/main
//   2. Crea una API Key con un límite muy alto (p. ej. limit 10000000, windowSec 3600)
//   3. Ejecuta:               k6 run --env API_KEY=rl_... bench/rate-limit.js
//
// Opcional: --env BASE_URL=http://localhost:3000
import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';
const API_KEY = __ENV.API_KEY;

if (!API_KEY) {
  throw new Error('Falta la variable de entorno API_KEY (k6 run --env API_KEY=rl_...)');
}

export const options = {
  stages: [
    { duration: '10s', target: 20 }, // ramp-up
    { duration: '30s', target: 20 }, // carga sostenida
    { duration: '5s', target: 0 }, // ramp-down
  ],
  thresholds: {
    http_req_failed: ['rate==0'], // ninguna petición debe fallar
    http_req_duration: ['p(95)<1000'],
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/test`, {
    headers: { 'x-api-key': API_KEY },
    tags: { name: 'GET /test' },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    // k6/Go canonicaliza las cabeceras: 'X-RateLimit-*' → 'X-Ratelimit-*'
    'limite publicado': (r) => r.headers['X-Ratelimit-Limit'] !== undefined,
  });
}
