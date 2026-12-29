import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import {
  type Database,
  DRIZZLE,
} from '../../shared/database/database.module.js';
import { type User, users } from './users.schema.js';

export type UserCredentials = Pick<
  User,
  'id' | 'username' | 'passwordHash' | 'isActive' | 'mustChangePassword'
>;

@Injectable()
export class UsersRepository {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  /** `email` deve chegar em lowercase. */
  findByEmail(email: string): Promise<UserCredentials | null> {
    return this.findOne(sql`lower(${users.email}) = ${email}`);
  }

  /** `username` deve chegar em UPPERCASE. */
  findByUsername(username: string): Promise<UserCredentials | null> {
    return this.findOne(sql`upper(${users.username}) = ${username}`);
  }

  findById(id: string): Promise<UserCredentials | null> {
    return this.findOne(sql`${users.id} = ${id}`);
  }

  private async findOne(where: SQL): Promise<UserCredentials | null> {
    const [user] = await this.db
      .select({
        id: users.id,
        username: users.username,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
      })
      .from(users)
      .where(where)
      .limit(1);

    return user ?? null;
  }
}
