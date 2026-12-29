import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { type UserCredentials, UsersRepository } from './users.repository.js';

export type { UserCredentials };

@Injectable()
export class UsersService {
  constructor(private readonly repository: UsersRepository) {}

  findById(id: string): Promise<UserCredentials | null> {
    return this.repository.findById(id);
  }

  findByIdentifier(identifier: string): Promise<UserCredentials | null> {
    const trimmed = identifier.trim();
    const email = trimmed.toLowerCase();

    return z.email().safeParse(email).success
      ? this.repository.findByEmail(email)
      : this.repository.findByUsername(trimmed.toUpperCase());
  }
}
