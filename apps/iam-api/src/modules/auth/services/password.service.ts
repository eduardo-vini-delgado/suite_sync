import { randomBytes } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';

// Os mesmos parâmetros para todos os hashes, inclusive o dummy: se divergirem,
// o tempo de resposta revela quais usuários existem.
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
} as const;

@Injectable()
export class PasswordService implements OnModuleInit {
  private readonly logger = new Logger(PasswordService.name);

  /** Hash usado quando o usuário não existe, para manter o custo do login. */
  dummyHash: string;

  async onModuleInit(): Promise<void> {
    this.dummyHash = await this.hash(randomBytes(32).toString('hex'));
  }

  hash(plain: string): Promise<string> {
    return argon2.hash(plain, ARGON2_OPTIONS);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plain);
    } catch (error) {
      // Só o tipo do erro: a mensagem pode conter trechos do hash.
      const reason = error instanceof Error ? error.name : 'erro desconhecido';
      this.logger.error(`Falha ao verificar hash armazenado (${reason})`);
      return false;
    }
  }
}
