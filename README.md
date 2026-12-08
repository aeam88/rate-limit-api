# 🛡️ Shield Rate-Limit API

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
    E --> G["Redis · Sliding Window<br/>ZADD → ZREMRANGEBYSCORE → ZCARD"]
    G --> H{"¿count ≤ limit?"}
    H -->|"Sí"| I["200 OK<br/>X-RateLimit-Limit / Remaining / Reset"]
    H -->|"No"| J["429 Too Many Requests<br/>Retry-After"]
    I --> K[("Log asíncrono<br/>PostgreSQL · usage_logs")]
    J --> K
```

### Paso a paso

1. **Identificación con SHA-256** — El cliente envía la llave en el header `x-api-key`. La llave real nunca se almacena: se calcula su hash SHA-256 y con él se busca la configuración. Primero se consulta la caché de Redis (`config:apikey:<hash>`, TTL de 5 minutos); solo en caso de *miss* se lee desde PostgreSQL. Si la llave está revocada, desactivada o expirada → `401` sin llegar a contar peticiones.

2. **Sliding Window en Redis** — Cada petición se registra en un Sorted Set (`rate:apikey:<id>`):
   - `ZADD` → inserta el timestamp actual de la petición.
   - `ZREMRANGEBYSCORE` → descarta los eventos fuera de la ventana deslizante.
   - `ZCARD` → cuenta las peticiones dentro de la ventana.
   - `EXPIRE` → autolimpieza de la key.

   Todo el *hot path* ocurre en Redis: sin tocar la base de datos, con latencia ultra baja.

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

Una vez que la aplicación esté corriendo, puedes acceder a la documentación interactiva completa en:

👉 [http://localhost:3000/docs](http://localhost:3000/docs)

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

## 🗺️ RoadMap
- [ ] Implementar SDK para Node.js y Python.
- [ ] Soporte para Webhooks al alcanzar el 80% de la cuota.
- [ ] Exportación de analíticas a CSV/PDF.
