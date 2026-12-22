import { Logger } from '@nestjs/common';
import { Redis } from 'ioredis';

export function createRedisClient(url: string): Redis {
  const logger = new Logger('Redis');
  const client = new Redis(url, {
    // Falhar rápido: sem isto os comandos ficam enfileirados com o Redis fora.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 500,
    connectTimeout: 2000,
  });

  // Um log por queda, não um por tentativa de reconexão. Só nome e mensagem:
  // o objeto de erro pode carregar os argumentos do AUTH.
  let down = false;
  client.on('error', (error: NodeJS.ErrnoException) => {
    if (down) return;
    down = true;
    logger.error(
      `Falha na conexão: ${error.name}: ${error.message || error.code}`,
    );
  });
  client.on('ready', () => {
    down = false;
  });

  return client;
}
