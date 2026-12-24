import { Injectable, UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../../users/users.service.js';
import type { LoginDto } from '../dto/login.dto.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import type { AccessTokenResult } from './token.types.js';

export interface LoginResult extends AccessTokenResult {
  user: AuthenticatedUser;
}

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
    private readonly tokens: TokenService,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    const user = await this.users.findByIdentifier(dto.identifier);

    // Sempre exatamente um verify, mesmo sem usuário: nenhum retorno antes dele.
    const hash = user?.passwordHash ?? this.passwords.dummyHash;
    const passwordOk = await this.passwords.verify(hash, dto.password);

    if (!user || !passwordOk || !user.isActive) {
      throw new UnauthorizedException({ message: 'Credenciais inválidas' });
    }

    // Só emite o token depois de a senha ser verificada.
    const token = await this.tokens.issueAccessToken({
      id: user.id,
      username: user.username,
    });

    return {
      ...token,
      user: {
        id: user.id,
        username: user.username,
        mustChangePassword: user.mustChangePassword,
      },
    };
  }
}
