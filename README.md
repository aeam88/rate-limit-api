# 🛡️ Shield Rate-Limit API

[![Build](https://img.shields.io/github/actions/workflow/status/aeam88/rate-limit-api/ci.yml?branch=main&label=build)](https://github.com/aeam88/rate-limit-api/actions/workflows/ci.yml)
![Coverage](https://raw.githubusercontent.com/aeam88/rate-limit-api/main/badges/coverage.svg)
![License](https://img.shields.io/badge/license-UNLICENSED-lightgrey)
![Node](https://img.shields.io/badge/node-%3E%3D18-339933)
![NestJS](https://img.shields.io/badge/NestJS-%E2%80%BA11.x-e0234e)

**Shield** es una infraestructura de Rate Limiting de alto rendimiento diseñada para proteger microservicios y APIs externas. Permite gestionar cuotas de tráfico dinámicas, monitorizar el consumo en tiempo real y asegurar la escalabilidad de tus servicios mediante una arquitectura desacoplada basada en Redis y PostgreSQL.

---

## 🚀 Funcionalidades Principales

### 🔑 Gestión de API Keys Profesional
- **Multi-tenancy:** Las llaves están vinculadas a usuarios/organizaciones.
- **Seguridad Superior:** Almacenamiento de llaves mediante hashing (SHA-256). Nunca guardamos la llave real.
- **Prefijos de Identificación:** Visualización segura de llaves en el dashboard (ej: `rl_live_...`).
- **CRUD Completo:** Creación, edición de límites y revocación instantánea.

### ⚡ Rate Limiting de Alto Rendimiento
- **Límites Dinámicos:** Configura límites de peticiones y ventanas de tiempo específicos para cada API Key.
- **Caché Distribuido:** Validación de cuotas mediante Redis para una latencia ultra baja.
- **Sliding Window Algorithm:** Implementación precisa del algoritmo de ventana deslizante.

### 📊 Analíticas e Insights
- **Logs de Uso:** Registro detallado de cada petición (éxitos y bloqueos).
- **Endpoints de Dashboard:** Datos listos para gráficas (Top endpoints, desglose de errores 429, historial de uso).

### 🛡️ Seguridad Administrativa
- **Autenticación JWT:** Dashboard protegido para la gestión de usuarios y llaves.
- **Protección contra Fuerza Bruta:** Rate limiting interno (Throttler) en rutas de login y registro.
- **Helmet:** Implementación de cabeceras de seguridad HTTP de grado industrial.

---

## ⚙️ ¿Cómo funciona?

Cada petición a un endpoint protegido pasa por el `RateLimitGuard` antes de llegar al handler. Este es el flujo completo, de principio a fin:

```mermaid
flowchart TD
    A["Cliente<br/>Header: x-api-key"] --> B["RateLimitGuard<br/>(NestJS)"]
    B --> C["Hash SHA-256<br/>de la API Key"]
    C --> D{"Config cacheada<br/>en Redis?"}
    D -->|"Hit · TTL 5 min"| E["Config de la Key<br/>límite · ventana · estado"]
    D -->|"Miss"| F[("PostgreSQL<br/>tabla api_keys")]
    F -->|"se cachea 300 s"| E
    E -->|"revocada o expirada"| Z["401 Unauthorized"]
    E --> G["Redis · Sliding Window<br/>script Lua atómico · EVALSHA"]
    G --> H{"¿count ≤ limit?"}
    H -->|"Sí"| I["200 OK<br/>X-RateLimit-Limit / Remaining / Reset"]
    H -->|"No"| J["429 Too Many Requests<br/>Retry-After"]
    I --> K[("Log asíncrono<br/>PostgreSQL · usage_logs")]
    J --> K
```

### Paso a paso

1. **Identificación con SHA-256** — El cliente envía la llave en el header `x-api-key`. La llave real nunca se almacena: se calcula su hash SHA-256 y con él se busca la configuración. Primero se consulta la caché de Redis (`config:apikey:<hash>`, TTL de 5 minutos); solo en caso de *miss* se lee desde PostgreSQL. Si la llave está revocada, desactivada o expirada → `401` sin llegar a contar peticiones.

2. **Sliding Window en Redis** — Cada petición se registra en un Sorted Set (`rate:apikey:<id>`) mediante un **script Lua atómico** (`EVALSHA`) que ejecuta en una sola ida y vuelta:
   - `ZADD` → inserta el timestamp actual de la petición (con miembro único, para que dos requests en el mismo milisegundo no colapsen).
   - `ZREMRANGEBYSCORE` → descarta los eventos fuera de la ventana deslizante.
   - `ZCARD` → cuenta las peticiones dentro de la ventana.
   - `EXPIRE` → autolimpieza de la key.

   Como Redis ejecuta el script completo sin interrupciones, no hay carreras entre peticiones concurrentes: 1 RTT en lugar de 4 comandos secuenciales. Todo el *hot path* ocurre en Redis, sin tocar la base de datos.

3. **Decisión: 200 o 429** — Si `count ≤ limit` la petición pasa con `200 OK`; de lo contrario se responde `429 Too Many Requests` con la cabecera `Retry-After`. Ambas respuestas incluyen `X-RateLimit-Limit`, `X-RateLimit-Remaining` y `X-RateLimit-Reset`, listos para que el cliente se adapte.

4. **Log asíncrono a PostgreSQL** — Tanto las peticiones aceptadas como las bloqueadas se registran en `usage_logs` (endpoint, IP, status). El insert captura sus errores, por lo que un fallo en la base de datos nunca rompe la respuesta. Estos datos alimentan después los endpoints de analíticas.

> **Revocación instantánea:** al editar o eliminar una llave se invalida su caché en Redis, así que el cambio surte efecto en la siguiente petición.

---

## 🧪 Ejemplo de uso real

### 1. Crear una API Key

Primero obtén un JWT con `POST /auth/login` o `POST /auth/register`, y luego crea una llave (en este ejemplo con un límite pequeño para poder ver el bloqueo):

```bash
curl -X POST http://localhost:3000/api-keys \
  -H "Authorization: Bearer <TU_JWT>" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Mi App", "limit": 5, "windowSec": 60 }'
```

```json
{
  "id": "6b1f0a4e-8c3d-4f27-9a15-2e7d9c0b5a11",
  "name": "Mi App",
  "prefix": "rl_3f8a",
  "limit": 5,
  "windowSec": 60,
  "isActive": true,
  "expiresAt": null,
  "createdAt": "2026-12-08T10:15:30.000Z",
  "rawKey": "rl_3f8a2c91d7b04e6f8a1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f34"
}
```

> ⚠️ **`rawKey` solo se muestra una vez.** Es la única vez que verás la llave real: guárdala. En la base de datos solo queda su hash SHA-256; `prefix` es lo que verás en el dashboard (`rl_3f8a...`).

### 2. Validar una petición

El endpoint de prueba `GET /test` está protegido por el `RateLimitGuard`:

```bash
curl -i http://localhost:3000/test \
  -H "x-api-key: rl_3f8a2c91d7b04e6f8a1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f34"
```

### 3. ✅ Respuesta de éxito (200)

```http
HTTP/1.1 200 OK
X-RateLimit-Limit: 5
X-RateLimit-Remaining: 4
X-RateLimit-Reset: 1796688060
Content-Type: application/json

{
  "message": "Si ves esto, no has superado el límite de tu API Key",
  "apiKeyInfo": {
    "id": "6b1f0a4e-8c3d-4f27-9a15-2e7d9c0b5a11",
    "name": "Mi App",
    "limit": 5,
    "windowSec": 60
  }
}
```

### 4. 🚫 Respuesta de bloqueo (429)

Al consumir los 5 requests de la ventana (6.ª petición):

```http
HTTP/1.1 429 Too Many Requests
X-RateLimit-Limit: 5
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1796688060
Retry-After: 60
Content-Type: application/json

{
  "message": "Rate limit exceeded",
  "retryAfter": 60
}
```

### 5. ❌ API Key inválida (401)

```bash
# Sin header → 401 "API Key is required"
curl -i http://localhost:3000/test

# Llave inexistente o revocada → 401 "Invalid API Key"
curl -i http://localhost:3000/test -H "x-api-key: rl_no_existe"
```

```http
HTTP/1.1 401 Unauthorized
Content-Type: application/json

{
  "message": "Invalid API Key",
  "error": "Unauthorized",
  "statusCode": 401
}
```

### 🧾 Cabeceras de respuesta

| Cabecera | Descripción |
|---|---|
| `X-RateLimit-Limit` | Máximo de peticiones permitidas por ventana para esta llave. |
| `X-RateLimit-Remaining` | Peticiones que quedan en la ventana actual. |
| `X-RateLimit-Reset` | Timestamp Unix (segundos) en el que se resetea la ventana. |
| `Retry-After` | Segundos a esperar antes de reintentar. **Solo se envía en `429`.** |

Las tres cabeceras `X-RateLimit-*` viajan tanto en el `200` como en el `429`, así que el cliente siempre puede anticiparse al bloqueo.

### 🎬 Demo rápida del bloqueo

```bash
for i in $(seq 1 6); do
  curl -s -o /dev/null -w "Request #$i → HTTP %{http_code}\n" \
    http://localhost:3000/test \
    -H "x-api-key: rl_3f8a2c91d7b04e6f8a1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f34"
done
```

```
Request #1 → HTTP 200
Request #2 → HTTP 200
Request #3 → HTTP 200
Request #4 → HTTP 200
Request #5 → HTTP 200
Request #6 → HTTP 429
```

---

## 📐 Decisiones técnicas y trade-offs

Las preguntas que de verdad importan en una entrevista técnica — respondidas con lo que hay en el código, incluyendo los trade-offs pendientes.

### ¿Por qué sliding window y no fixed window o token bucket?

- **Fixed window:** la más barata (un contador), pero en el cambio de ventana se cuelan hasta el doble de peticiones (fin de una + inicio de la siguiente).
- **Token bucket:** solo 2 números y permite *burst*, pero no cumple el contrato "X peticiones por Y segundos": deja pasar un pico de `limit` justo al abrir la ventana.
- **Sliding window (la elegida):** un ZSET con el timestamp de cada request → cuenta exactamente lo que cayó dentro de la ventana. Trade-off: memoria O(n) por llave y más idas y vueltas a Redis. Con límites típicos (cientos por ventana) el coste es despreciable frente a la precisión que gana.

### ¿Cómo se garantiza la atomicidad en Redis?

- **Script Lua (`EVALSHA`):** la secuencia `ZADD → ZREMRANGEBYSCORE → ZCARD → EXPIRE` vive dentro de un único script que Redis ejecuta de forma atómica, sin interrupciones. Sin carreras entre peticiones concurrentes, y en **1 RTT** en lugar de 4 comandos secuenciales.
- ioredis lo maneja con `defineCommand`: usa `EVALSHA` y reintenta con `EVAL` automáticamente si Redis se reinicia (`NOSCRIPT`).
- `MULTI/EXEC` también garantizaría atomicidad, pero enviaría los mismos 4 comandos (4 RTTs) y no permite lógica condicional dentro. El script Lua, además, deja la ventana deslizante autocontenida y testeable.

### ¿Qué pasa si Redis se cae? (fail-open o fail-closed)

- **Hoy: fail-closed de facto.** No hay fallback ni try/catch en el guard: si Redis no responde, la petición no se sirve (error/timeout) — el tráfico no pasa sin contar.
- **Fail-open** mantendría el gateway vivo, pero dejaría el upstream desprotegido justo en el peor momento (un pico o un ataque durante la caída).
- **Fail-closed** protege el upstream a costa de la disponibilidad propia: es la posición correcta para Shield, que protege servicios costosos.
- **Mejora prevista:** un fallback local en memoria (mini token bucket por proceso) mientras Redis vuelve → disponibilidad sin abrir la puerta.

### ¿Por qué SHA-256 para las API Keys y bcrypt para contraseñas?

| | API Key | Contraseña |
|---|---|---|
| Secreto | `randomBytes(32)` → 256 bits de entropía real | Elegida por el humano → entropía baja |
| Necesita | Lookup determinista por hash (BD + caché) | Resistencia a fuerza bruta |
| Algoritmo | **SHA-256**: rápido y determinista | **bcrypt** (cost 10): lento a propósito + salt |

- bcrypt es imposible para API keys: su salt por hash impide `findUnique({ where: { key: hashedKey } })` — no podrías buscar la llave por su hash.
- SHA-256 sería letal para contraseñas: con una GPU, miles de millones de candidatos por segundo.
- Además nadie fuerza bruta una API key aleatoria de 64 caracteres hexadecimales: no hay diccionario que aplicar.

### ¿Los logs se escriben de forma asíncrona para no sumar latencia?

- **Parcialmente.** `logUsage()` se ejecuta en el path de la respuesta, pero captura sus propios errores (`.catch()`): si PostgreSQL falla, se pierde el log y la respuesta sale igual — nunca rompe la petición.
- **Coste actual:** un INSERT por petición antes de responder (pocos milisegundos).
- **Alternativas:** *fire-and-forget* (0 ms añadidos, pero puede perder logs si el proceso termina), cola con worker tipo BullMQ (0 ms en el hot path y logs garantizados, a costa de más infraestructura) o *batching* (varios logs en un solo INSERT).
- En un rate limiter el hot path pesa más que la durabilidad del log: por eso el error queda silenciado pero el INSERT sigue en línea.

---

## 🛠️ Stack Tecnológico

- **Framework:** [NestJS](https://nestjs.com/) (Node.js)
- **Base de Datos:** [PostgreSQL](https://www.postgresql.org/) con [Prisma ORM](https://www.prisma.io/)
- **Caché y Mensajería:** [Redis](https://redis.io/) (ioredis)
- **Seguridad:** Passport JWT, Bcrypt, Helmet
- **Documentación:** Swagger (OpenAPI 3.0)
- **Observabilidad:** NestJS Terminus (Health Checks) & Winston (Structured Logging)

---

## 📦 Instalación y Setup

### 1. Requisitos previos
- Node.js (v18+)
- Docker y Docker Compose

### 2. Configuración
Asegúrate de configurar tus variables de entorno en el archivo `.env`:
- `DATABASE_URL`
- `REDIS_HOST`
- `REDIS_PORT`
- `JWT_SECRET`

### 3. Levantar Infraestructura (DB & Redis)
```bash
docker-compose up -d
```

### 4. Inicializar Base de Datos
```bash
npx prisma migrate dev
```

### 5. Iniciar la Aplicación
```bash
# Desarrollo
npm run start:dev

# Producción
npm run build
npm run start:prod
```

---

## 📖 Documentación de la API

Documentación interactiva completa (Swagger / OpenAPI 3.0), desplegada:

👉 **[https://rate-limit-api-c311.onrender.com/docs](https://rate-limit-api-c311.onrender.com/docs)**

Aquí podrás probar todos los flujos de autenticación, gestión de llaves y analíticas.

---

## 🩺 Monitoreo de Salud

La API expone un endpoint de salud para sistemas de orquestación (Kubernetes/AWS):
- **URL:** `GET /health`
- **Verifica:** Conexión a PostgreSQL y estado del servicio.

---

## 🎥 Video

https://github.com/user-attachments/assets/ba54b895-0253-4eeb-900d-2d93a8875764

---

## 🧪 Tests y 📊 Métricas

### Suites de test

| Comando | Qué ejecuta | Requisitos |
|---|---|---|
| `npm run test` | Unitarios (Jest): `RateLimitService` (script Lua atómico), `RateLimitGuard` (200 / 429 / 401 + cabeceras) y `ApiKeysService` (hash SHA-256, caché, revocación) | ninguno |
| `npm run test:cov` | Unitarios + cobertura (alimenta el badge de la cabecera) | ninguno |
| `npm run test:e2e` | E2E: arranca la aplicación completa y peticiona `GET /` con supertest | `DATABASE_URL` y `REDIS_URL` válidos (`.env`) |
| `npm run lint` | ESLint con `--fix` sobre `src/` y `test/` | ninguno |

**23 tests en 4 suites.** La cobertura se centra en el hot path del rate limiter (guard y servicio: ~100 % de statements); el resto de módulos (auth, users, analytics) aún no tiene tests y el badge lo refleja sin maquillar — ahí está el trabajo pendiente.

### CI

En cada push y PR a `main`, [GitHub Actions](.github/workflows/ci.yml) ejecuta lint → migraciones sobre un **PostgreSQL 16 y Redis 7 efímeros** → unitarios con cobertura → e2e. Después regenera y commitea `badges/coverage.svg`, así que el badge de build y el de cobertura de la cabecera siempre reflejan el último `main`.

### 📊 Benchmark real (k6)

Nada de "latencia ultra baja" sin datos. Este es el hot path completo (`GET /test` → guard → Redis → INSERT en `usage_logs` → respuesta), medido con [k6](https://k6.io):

```bash
k6 run --env API_KEY=rl_... bench/rate-limit.js
```

```text
http_req_duration..............: avg=224.19ms min=169.26ms med=228.94ms max=551.4ms p(90)=241.18ms p(95)=246.96ms
http_reqs......................: 3359   74.633281/s
http_req_failed................: 0.00%  0 out of 3359
```

| Métrica | Valor |
|---|---|
| Throughput | **74,6 req/s** |
| Latencia **p95** | **247 ms** |
| Media / mediana | 224 ms / 229 ms |
| Mínima / máxima | 169 ms / 551 ms |
| Errores | **0 %** (3359/3359 → 200 OK) |

**Condiciones:** 20 VUs durante 45 s (10 s de ramp-up, 30 s de carga sostenida, 5 s de ramp-down), proceso único de Node 22 en macOS arm64, Redis en **Upstash** y PostgreSQL en **Neon** (ambos cloud, con TLS) y un INSERT por petición en `usage_logs`.

**Lectura honesta:** la latencia la dominan los RTTs a la infraestructura cloud, no el rate limiter — una petición simple sin carga tarda ~177 ms y `GET /health` (sin Redis ni logging) ~63 ms. Con Redis y Postgres en local el hot path debería bajar a decenas de milisegundos; pendiente de medir antes de publicar esa cifra.

Para reproducirlo:

```bash
npm run build && node dist/main        # terminal 1: levanta la API
# terminal 2: crea una API Key con un límite muy alto (p. ej. limit 10000000, windowSec 3600)
k6 run --env API_KEY=rl_... bench/rate-limit.js
```

El script falla (`http_req_failed rate==0`, `p(95)<1000`) si alguna petición no devuelve 200 o la latencia se dispara.

---

## 🗺️ RoadMap
- [ ] Implementar SDK para Node.js y Python.
- [ ] Soporte para Webhooks al alcanzar el 80% de la cuota.
- [ ] Exportación de analíticas a CSV/PDF.
- [ ] Fallback local en memoria si Redis cae (fail-open controlado).
