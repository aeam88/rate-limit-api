import { RateLimitService } from './rate-limit.service';
import { RedisService } from '../redis/redis.service';

type DefineCommandArgs = [
  name: string,
  definition: { lua: string; numberOfKeys?: number },
];
type SlidingWindowArgs = [
  key: string,
  now: number,
  windowSec: number,
  member: string,
];

interface MockRedisClient {
  defineCommand: jest.Mock<void, DefineCommandArgs>;
  slidingWindowCount: jest.Mock<Promise<number>, SlidingWindowArgs>;
  [key: string]: unknown;
}

describe('RateLimitService', () => {
  let service: RateLimitService;
  let client: MockRedisClient;
  let slidingWindowCount: jest.Mock<Promise<number>, SlidingWindowArgs>;

  beforeEach(() => {
    slidingWindowCount = jest.fn<Promise<number>, SlidingWindowArgs>();
    client = {
      defineCommand: jest.fn<void, DefineCommandArgs>((name) => {
        client[name] = slidingWindowCount;
      }),
      slidingWindowCount,
    };
    const redisService = {
      getClient: () => client,
    } as unknown as RedisService;

    service = new RateLimitService(redisService);
  });

  it('registra el comando Lua una sola vez con el script atómico', async () => {
    slidingWindowCount.mockResolvedValue(1);

    await service.isAllowed('apikey:abc', 10, 60);
    await service.isAllowed('apikey:abc', 10, 60);

    expect(client.defineCommand).toHaveBeenCalledTimes(1);

    const [, definition] = client.defineCommand.mock.calls[0];
    expect(definition.numberOfKeys).toBe(1);
    expect(definition.lua).toContain('ZADD');
    expect(definition.lua).toContain('ZREMRANGEBYSCORE');
    expect(definition.lua).toContain('ZCARD');
    expect(definition.lua).toContain('EXPIRE');
  });

  it('permite la petición cuando count <= limit', async () => {
    slidingWindowCount.mockResolvedValue(5);

    const result = await service.isAllowed('apikey:abc', 5, 60);

    expect(result).toEqual({ allowed: true, count: 5, limit: 5 });
  });

  it('bloquea la petición cuando count > limit', async () => {
    slidingWindowCount.mockResolvedValue(6);

    const result = await service.isAllowed('apikey:abc', 5, 60);

    expect(result).toEqual({ allowed: false, count: 6, limit: 5 });
  });

  it('consulta con la clave rate: y la ventana en segundos', async () => {
    slidingWindowCount.mockResolvedValue(1);

    await service.isAllowed('apikey:abc', 10, 60);

    const [key, , windowSec] = slidingWindowCount.mock.calls[0];
    expect(key).toBe('rate:apikey:abc');
    expect(windowSec).toBe(60);
  });

  it('usa un miembro único por petición (dos requests en el mismo ms no colapsan)', async () => {
    slidingWindowCount.mockResolvedValue(1);

    await service.isAllowed('apikey:abc', 10, 60);
    await service.isAllowed('apikey:abc', 10, 60);

    const memberA = slidingWindowCount.mock.calls[0][3];
    const memberB = slidingWindowCount.mock.calls[1][3];

    expect(memberA).not.toBe(memberB);
  });
});
