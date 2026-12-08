import { ExecutionContext, HttpException } from '@nestjs/common';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitService } from './rate-limit.service';
import { ApiKeysService } from '../api-keys/api-keys.service';

const apiKeyConfig = {
  id: '6b1f0a4e-8c3d-4f27-9a15-2e7d9c0b5a11',
  name: 'Mi App',
  limit: 5,
  windowSec: 60,
};

interface MockRequest {
  headers: Record<string, string | undefined>;
  url: string;
  ip: string;
  apiKey?: unknown;
}

function createContext(headers: Record<string, string | undefined>) {
  const req: MockRequest = { headers, url: '/test', ip: '127.0.0.1' };
  const res = { setHeader: jest.fn() };
  const context = {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;

  return { context, req, res };
}

describe('RateLimitGuard', () => {
  let guard: RateLimitGuard;
  let rateLimitService: { isAllowed: jest.Mock };
  let apiKeysService: { validateKey: jest.Mock; logUsage: jest.Mock };

  beforeEach(() => {
    rateLimitService = { isAllowed: jest.fn() };
    apiKeysService = { validateKey: jest.fn(), logUsage: jest.fn() };

    guard = new RateLimitGuard(
      rateLimitService as unknown as RateLimitService,
      apiKeysService as unknown as ApiKeysService,
    );
  });

  it('rechaza con 401 si no viene el header x-api-key', async () => {
    const { context } = createContext({});

    await expect(guard.canActivate(context)).rejects.toThrow(
      'API Key is required',
    );
    expect(apiKeysService.validateKey).not.toHaveBeenCalled();
    expect(rateLimitService.isAllowed).not.toHaveBeenCalled();
  });

  it('rechaza con 401 si la llave no existe o está revocada', async () => {
    apiKeysService.validateKey.mockResolvedValue(null);
    const { context } = createContext({ 'x-api-key': 'rl_no_existe' });

    await expect(guard.canActivate(context)).rejects.toThrow('Invalid API Key');
    expect(rateLimitService.isAllowed).not.toHaveBeenCalled();
    expect(apiKeysService.logUsage).not.toHaveBeenCalled();
  });

  it('deja pasar con 200 y publica las cabeceras X-RateLimit-*', async () => {
    apiKeysService.validateKey.mockResolvedValue(apiKeyConfig);
    rateLimitService.isAllowed.mockResolvedValue({
      allowed: true,
      count: 2,
      limit: 5,
    });
    const { context, req, res } = createContext({
      'x-api-key': 'rl_3f8a',
    });

    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(req.apiKey).toEqual(apiKeyConfig);

    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Limit', 5);
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 3);
    expect(res.setHeader).toHaveBeenCalledWith(
      'X-RateLimit-Reset',
      expect.any(Number),
    );
    // Retry-After solo viaja en el 429
    expect(res.setHeader).not.toHaveBeenCalledWith(
      'Retry-After',
      expect.anything(),
    );

    expect(apiKeysService.logUsage).toHaveBeenCalledWith(
      apiKeyConfig.id,
      200,
      '/test',
      '127.0.0.1',
    );
  });

  it('bloquea con 429, Retry-After y log de uso cuando se supera el límite', async () => {
    apiKeysService.validateKey.mockResolvedValue(apiKeyConfig);
    rateLimitService.isAllowed.mockResolvedValue({
      allowed: false,
      count: 6,
      limit: 5,
    });
    const { context, res } = createContext({ 'x-api-key': 'rl_3f8a' });

    const error: unknown = await guard
      .canActivate(context)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpException);
    const httpError = error as HttpException;
    expect(httpError.getStatus()).toBe(429);
    expect(httpError.getResponse()).toEqual({
      message: 'Rate limit exceeded',
      retryAfter: 60,
    });
    expect(res.setHeader).toHaveBeenCalledWith('X-RateLimit-Remaining', 0);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', 60);

    expect(apiKeysService.logUsage).toHaveBeenCalledWith(
      apiKeyConfig.id,
      429,
      '/test',
      '127.0.0.1',
    );
  });
});
