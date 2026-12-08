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
