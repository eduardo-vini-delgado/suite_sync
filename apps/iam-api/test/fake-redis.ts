/** Imita o que o RateLimitService usa do Redis, em memória e sem expiração real. */
import type { Mock } from 'vitest';

type Eval = (
  s: string,
  n: number,
  key: string,
  ttl: number,
) => Promise<number[]>;

interface FakeRedis {
  counters: Map<string, number>;
  eval: Mock<Eval>;
  del: Mock<(key: string) => Promise<number>>;
  quit: Mock<() => Promise<string>>;
  disconnect: Mock<() => void>;
}

export function fakeRedis(): FakeRedis {
  const counters = new Map<string, number>();

  return {
    counters,
    eval: vi.fn(
      async (_script: string, _keys: number, key: string, ttl: number) => {
        const count = (counters.get(key) ?? 0) + 1;
        counters.set(key, count);
        return [count, ttl];
      },
    ),
    del: vi.fn(async (key: string) => Number(counters.delete(key))),
    quit: vi.fn(async () => 'OK'),
    disconnect: vi.fn(),
  };
}
