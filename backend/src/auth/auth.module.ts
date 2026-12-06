import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { CorePersistenceModule } from '../core/core-persistence.module';
import { AuthController } from './auth.controller';
import { AuthCookieService } from './auth-cookie.service';
import { AuthService } from './auth.service';
import { AuthBootstrapGuard, CsrfGuard, SessionAuthGuard } from './auth.guards';
import { CsrfService } from './csrf.service';
import { authModels } from './auth.schemas';

@Module({
  imports: [
    MongooseModule.forFeature(authModels),
    RateLimitModule,
    CorePersistenceModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthCookieService,
    CsrfService,
    AuthBootstrapGuard,
    CsrfGuard,
    SessionAuthGuard,
  ],
  exports: [AuthService, CsrfGuard, SessionAuthGuard],
})
export class AuthModule {}
