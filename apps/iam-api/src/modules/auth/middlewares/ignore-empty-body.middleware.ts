import type { IncomingHttpHeaders } from 'node:http';
import { Injectable, type NestMiddleware } from '@nestjs/common';

/**
 * Para rotas sem corpo. Alguns clientes enviam `Content-Type` mesmo assim, e o
 * parser JSON do Fastify responde 400 a um corpo vazio. Sem o header, não há
 * parse. Roda antes da leitura do corpo.
 */
@Injectable()
export class IgnoreEmptyBodyMiddleware implements NestMiddleware {
  use(
    { headers }: { headers: IncomingHttpHeaders },
    _res: unknown,
    next: () => void,
  ): void {
    const length = headers['content-length'];
    const empty = length === undefined || length === '0';

    if (empty && headers['transfer-encoding'] === undefined) {
      delete headers['content-type'];
    }
    next();
  }
}
