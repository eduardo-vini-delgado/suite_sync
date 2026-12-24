import { Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../../users/users.service.js';
import type { LoginDto } from '../dto/login.dto.js';
import { PasswordService } from './password.service.js';

export interface AuthenticatedUser {
  id: string;
  username: string;
  mustChangePassword: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
  ) {}

  async login(dto: LoginDto): Promise<AuthenticatedUser> {
    const user = await this.users.findByIdentifier(dto.identifier);

    // Sempre exatamente um verify, mesmo sem usuário: nenhum retorno antes dele.
    const hash = user?.passwordHash ?? this.passwords.dummyHash;
    const passwordOk = await this.passwords.verify(hash, dto.password);

    if (!user || !passwordOk || !user.isActive) {
      throw new UnauthorizedException({ message: 'Credenciais inválidas' });
    }

    return {
      id: user.id,
      username: user.username,
      mustChangePassword: user.mustChangePassword,
    };
  }
}
