import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { AuthController, DevBootstrap, UsersController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';

@Module({
  controllers: [AuthController, UsersController],
  providers: [AuthService, DevBootstrap, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService, DevBootstrap],
})
export class AuthModule {}
