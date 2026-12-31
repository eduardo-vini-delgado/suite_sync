import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
  RequestMethod,
} from '@nestjs/common';
import { BranchesModule } from '../branches/branches.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuthController } from './controllers/auth.controller.js';
import { JwksController } from './controllers/jwks.controller.js';
import { IgnoreEmptyBodyMiddleware } from './middlewares/ignore-empty-body.middleware.js';
import { AuthService } from './services/auth.service.js';
import { PasswordService } from './services/password.service.js';
import { SessionService } from './services/session.service.js';
import { TokenService } from './services/token.service.js';

@Module({
  imports: [UsersModule, BranchesModule],
  controllers: [AuthController, JwksController],
  providers: [AuthService, PasswordService, SessionService, TokenService],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(IgnoreEmptyBodyMiddleware)
      .forRoutes(
        { path: 'auth/refresh', method: RequestMethod.POST },
        { path: 'auth/logout', method: RequestMethod.POST },
      );
  }
}
