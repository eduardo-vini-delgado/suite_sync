import { trustProxySchema } from './env.schema.js';

/** Opções do FastifyAdapter, compartilhadas entre o `main.ts` e os testes. */
export function fastifyOptions() {
  return {
    logger: false,
    trustProxy: trustProxySchema.parse(process.env.TRUST_PROXY),
  };
}
