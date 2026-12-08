import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Redis from 'ioredis';
import { RedisService } from '../redis/redis.service';

/**
 * Sliding window log ejecutado de forma atómica en una sola ida y vuelta (EVALSHA).
 * Redis ejecuta el script completo sin interrupciones: no hay carreras entre
 * peticiones concurrentes (ZADD → ZREMRANGEBYSCORE → ZCARD → EXPIRE).
 *
 * KEYS[1] : clave del contador (rate:apikey:<id>)
 * ARGV[1] : timestamp actual (ms)
 * ARGV[2] : tamaño de ventana (segundos)
 * ARGV[3] : miembro único de esta petición
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowSec = tonumber(ARGV[2])
local windowStart = now - (windowSec * 1000)

redis.call('ZADD', key, now, ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, windowStart)
local count = redis.call('ZCARD', key)
redis.call('EXPIRE', key, windowSec)

return count
`;

interface SlidingWindowRedis extends Redis {
  slidingWindowCount(
    key: string,
    now: number,
    windowSec: number,
    member: string,
  ): Promise<number>;
}

@Injectable()
export class RateLimitService {
  private commandRegistered = false;

  constructor(private redisService: RedisService) {}

  async isAllowed(key: string, limit: number, windowSec: number) {
    const client = this.redisService.getClient();

    // defineCommand usa EVALSHA y reintenta con EVAL si Redis se reinicia (NOSCRIPT).
    if (!this.commandRegistered) {
      client.defineCommand('slidingWindowCount', {
        numberOfKeys: 1,
        lua: SLIDING_WINDOW_LUA,
      });
      this.commandRegistered = true;
    }

    const redis = client as SlidingWindowRedis;

    const now = Date.now();
    const redisKey = `rate:${key}`;
    // Miembro único por petición: dos requests en el mismo milisegundo
    // no colapsan en una sola entrada del ZSET.
    const member = `${now}:${randomUUID()}`;

    const count = await redis.slidingWindowCount(
      redisKey,
      now,
      windowSec,
      member,
    );

    return {
      allowed: count <= limit,
      count,
      limit,
    };
  }
}
