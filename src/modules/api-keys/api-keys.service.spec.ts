import { createHash } from 'crypto';
import { NotFoundException } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import type { ApiKey } from '../../generated/prisma/client';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const storedKey: ApiKey = {
  id: '6b1f0a4e-8c3d-4f27-9a15-2e7d9c0b5a11',
  key: sha256('rl_raw'),
  name: 'Mi App',
  prefix: 'rl_3f8a',
  userId: 'user-1',
  limit: 5,
  windowSec: 60,
  isActive: true,
  expiresAt: null,
  deletedAt: null,
  lastUsedAt: null,
  createdAt: new Date('2026-12-08T10:15:30.000Z'),
  updatedAt: new Date('2026-12-08T10:15:30.000Z'),
};

interface CreateArgs {
  data: {
    key: string;
    name: string;
    prefix: string;
    userId: string;
    limit: number;
    windowSec: number;
    expiresAt: Date | null;
  };
}

type CreatedRow = CreateArgs['data'] & {
  id: string;
  createdAt: Date;
  updatedAt: Date;
};

interface UpdateArgs {
  where: { id: string };
  data: Record<string, unknown>;
}

interface Mocks {
  service: ApiKeysService;
  prisma: {
    apiKey: {
      create: jest.Mock<Promise<CreatedRow>, [CreateArgs]>;
      findMany: jest.Mock;
      findFirst: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock<Promise<ApiKey>, [UpdateArgs]>;
    };
    usageLog: { create: jest.Mock };
  };
  redis: { get: jest.Mock; set: jest.Mock; del: jest.Mock };
}

function createService(): Mocks {
  const prisma = {
    apiKey: {
      create: jest.fn<Promise<CreatedRow>, [CreateArgs]>(
        ({ data }: CreateArgs) =>
          Promise.resolve({
            id: '6b1f0a4e-8c3d-4f27-9a15-2e7d9c0b5a11',
            ...data,
            createdAt: new Date('2026-12-08T10:15:30.000Z'),
            updatedAt: new Date('2026-12-08T10:15:30.000Z'),
          }),
      ),
      findMany: jest.fn().mockResolvedValue([storedKey]),
      findFirst: jest.fn().mockResolvedValue(storedKey),
      findUnique: jest.fn().mockResolvedValue(storedKey),
      update: jest
        .fn<Promise<ApiKey>, [UpdateArgs]>()
        .mockResolvedValue(storedKey),
    },
    usageLog: { create: jest.fn().mockResolvedValue({}) },
  };

  const redis = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
  };

  const service = new ApiKeysService(
    prisma as unknown as PrismaService,
    { getClient: () => redis } as unknown as RedisService,
  );

  return { service, prisma, redis };
}

describe('ApiKeysService', () => {
  let mocks: Mocks;

  beforeEach(() => {
    mocks = createService();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('create', () => {
    it('almacena solo el hash SHA-256, nunca la llave real', async () => {
      const result = await mocks.service.create(
        { name: 'Mi App', limit: 5, windowSec: 60 },
        'user-1',
      );

      const saved = mocks.prisma.apiKey.create.mock.calls[0][0].data;
      expect(saved.key).toMatch(/^[0-9a-f]{64}$/);
      expect(saved.key).toBe(sha256(result.rawKey));
      expect(saved.key).not.toBe(result.rawKey);
    });

    it('genera una llave rl_ de 64 hex y un prefijo de visualización', async () => {
      const result = await mocks.service.create({ name: 'Mi App' }, 'user-1');

      expect(result.rawKey).toMatch(/^rl_[0-9a-f]{64}$/);
      expect(result.prefix).toBe(result.rawKey.substring(0, 7));
      // el prefijo no deja filtrar el resto de la llave
      expect(result.prefix).toHaveLength(7);
      expect(result.rawKey.startsWith(result.prefix)).toBe(true);
    });

    it('aplica los límites por defecto (100 req / 60 s) y expiración opcional', async () => {
      const sinDefaults = await mocks.service.create({ name: 'A' }, 'user-1');
      expect(sinDefaults.limit).toBe(100);
      expect(sinDefaults.windowSec).toBe(60);

      const conExpiracion = await mocks.service.create(
        { name: 'B', expiresInDays: 30 },
        'user-1',
      );
      expect(conExpiracion.expiresAt).not.toBeNull();
      const daysLeft =
        (conExpiracion.expiresAt!.getTime() - Date.now()) /
        (24 * 60 * 60 * 1000);
      expect(daysLeft).toBeGreaterThan(29);
      expect(daysLeft).toBeLessThanOrEqual(30);
    });
  });

  describe('validateKey', () => {
    it('sirve desde caché sin tocar PostgreSQL', async () => {
      mocks.redis.get.mockResolvedValue(JSON.stringify(storedKey));

      const result = await mocks.service.validateKey('rl_raw');

      // JSON.parse devuelve feas como string: es exactamente lo que viaja en la caché
      expect(result).toEqual(JSON.parse(JSON.stringify(storedKey)));
      expect(mocks.prisma.apiKey.findUnique).not.toHaveBeenCalled();
      // la caché se consulta por el hash, jamás por la llave en claro
      expect(mocks.redis.get).toHaveBeenCalledWith(
        `config:apikey:${sha256('rl_raw')}`,
      );
    });

    it('en cache miss busca por hash y cachea con TTL de 300 s', async () => {
      const result = await mocks.service.validateKey('rl_raw');

      expect(result).toEqual(storedKey);
      expect(mocks.prisma.apiKey.findUnique).toHaveBeenCalledWith({
        where: { key: sha256('rl_raw') },
      });
      expect(mocks.redis.set).toHaveBeenCalledWith(
        `config:apikey:${sha256('rl_raw')}`,
        expect.any(String),
        'EX',
        300,
      );
    });

    it('rechaza llaves inexistentes, revocadas o expiradas', async () => {
      mocks.prisma.apiKey.findUnique.mockResolvedValue(null);
      expect(await mocks.service.validateKey('rl_mala')).toBeNull();

      mocks.prisma.apiKey.findUnique.mockResolvedValue({
        ...storedKey,
        isActive: false,
      });
      expect(await mocks.service.validateKey('rl_raw')).toBeNull();

      mocks.prisma.apiKey.findUnique.mockResolvedValue({
        ...storedKey,
        deletedAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      expect(await mocks.service.validateKey('rl_raw')).toBeNull();

      mocks.prisma.apiKey.findUnique.mockResolvedValue({
        ...storedKey,
        expiresAt: new Date(Date.now() - 1000),
      });
      expect(await mocks.service.validateKey('rl_raw')).toBeNull();

      expect(mocks.redis.set).not.toHaveBeenCalled();
    });

    it('invalida la caché si la llave está revocada o expirada', async () => {
      mocks.redis.get.mockResolvedValue(
        JSON.stringify({ ...storedKey, isActive: false }),
      );
      expect(await mocks.service.validateKey('rl_raw')).toBeNull();
      expect(mocks.redis.del).toHaveBeenCalledWith(
        `config:apikey:${sha256('rl_raw')}`,
      );
    });
  });

  describe('update / remove (revocación instantánea)', () => {
    it('update lanza 404 si la llave no pertenece al usuario', async () => {
      mocks.prisma.apiKey.findFirst.mockResolvedValue(null);

      await expect(
        mocks.service.update('otra', 'user-1', { limit: 10 }),
      ).rejects.toThrow(NotFoundException);
    });

    it('update limpia la caché para que el cambio aplique en la siguiente petición', async () => {
      await mocks.service.update(storedKey.id, 'user-1', { limit: 10 });

      expect(mocks.prisma.apiKey.update).toHaveBeenCalled();
      expect(mocks.redis.del).toHaveBeenCalledWith(
        `config:apikey:${storedKey.key}`,
      );
    });

    it('remove hace soft delete, desactiva la llave y limpia la caché', async () => {
      const result = await mocks.service.remove(storedKey.id, 'user-1');

      expect(result).toEqual({ deleted: true });
      const updateArgs = mocks.prisma.apiKey.update.mock.calls[0][0];
      expect(updateArgs.data.deletedAt).toBeInstanceOf(Date);
      expect(updateArgs.data.isActive).toBe(false);
      expect(mocks.redis.del).toHaveBeenCalledWith(
        `config:apikey:${storedKey.key}`,
      );
    });

    it('remove lanza 404 si la llave no existe', async () => {
      mocks.prisma.apiKey.findFirst.mockResolvedValue(null);

      await expect(mocks.service.remove('no-existe', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('logUsage', () => {
    it('registra la petición en usage_logs', async () => {
      await mocks.service.logUsage(storedKey.id, 200, '/test', '127.0.0.1');

      expect(mocks.prisma.usageLog.create).toHaveBeenCalledWith({
        data: {
          apiKeyId: storedKey.id,
          status: 200,
          endpoint: '/test',
          ip: '127.0.0.1',
        },
      });
    });

    it('si PostgreSQL falla, el error queda silenciado y no rompe la petición', async () => {
      mocks.prisma.usageLog.create.mockRejectedValue(new Error('db down'));

      await expect(
        mocks.service.logUsage(storedKey.id, 200, '/test'),
      ).resolves.toBeUndefined();
      expect(console.error).toHaveBeenCalled();
    });
  });
});
