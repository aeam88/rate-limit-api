import type { ApiKey } from '../generated/prisma/client';

declare global {
  namespace Express {
    /**
     * Usuario autenticado que passport coloca en `req.user`:
     * - Flujo JWT (JwtStrategy.validate): { userId, email }
     * - Flujo OAuth (estrategias Google/GitHub): OAuthProfile durante el callback
     */
    interface User {
      userId?: string;
      email?: string | null;
      provider?: string;
      providerId?: string;
      name?: string | null;
      avatarUrl?: string | null;
    }

    interface Request {
      apiKey?: ApiKey;
    }
  }
}
