import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginAttempts } from './login-attempts';
import { PasswordQueue } from './password-queue';
import { SessionsService } from './sessions.service';
import { TokensService } from './tokens.service';

@Module({
  imports: [UsersModule, JwtModule.register({})], // each token kind passes its own secret
  controllers: [AuthController],
  providers: [
    AuthService,
    LoginAttempts,
    PasswordQueue,
    SessionsService,
    TokensService,
    // APP_GUARD applies to the whole application, not only to this module
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AuthModule {}
