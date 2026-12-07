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
import {
  OnboardingController,
  InvitationController,
} from './onboarding.controller';
import { EmailVerificationService } from './email-verification.service';
import { InvitationService } from './invitation.service';
import { OnboardingMail } from './onboarding-mail';

@Module({
  imports: [
    MongooseModule.forFeature(authModels),
    RateLimitModule,
    CorePersistenceModule,
  ],
  controllers: [AuthController, OnboardingController, InvitationController],
  providers: [
    AuthService,
    AuthCookieService,
    CsrfService,
    AuthBootstrapGuard,
    CsrfGuard,
    SessionAuthGuard,
    EmailVerificationService,
    InvitationService,
    OnboardingMail,
  ],
  exports: [AuthService, CsrfGuard, SessionAuthGuard],
})
export class AuthModule {}
