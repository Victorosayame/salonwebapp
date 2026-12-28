import { Module } from '@nestjs/common';

import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { CorePersistenceModule } from '../core/core-persistence.module';
import { AuthController } from './auth.controller';
import { AuthCookieService } from './auth-cookie.service';
import { AuthService } from './auth.service';
import { AuthBootstrapGuard, CsrfGuard, SessionAuthGuard } from './auth.guards';
import { CsrfService } from './csrf.service';
import { AuthSecurityModule } from './auth-security.module';
import {
  OnboardingController,
  InvitationController,
} from './onboarding.controller';
import { EmailVerificationService } from './email-verification.service';
import { InvitationService } from './invitation.service';
import {
  PasswordController,
  PasswordExceptionFilter,
} from './password.controller';
import { PasswordService } from './password.service';
import { SessionAdministrationService } from './session-administration.service';
import {
  SessionAdministrationController,
  SessionAdministrationFilter,
} from './session-administration.controller';

@Module({
  imports: [AuthSecurityModule, RateLimitModule, CorePersistenceModule],
  controllers: [
    AuthController,
    OnboardingController,
    InvitationController,
    PasswordController,
    SessionAdministrationController,
  ],
  providers: [
    AuthService,
    AuthCookieService,
    CsrfService,
    AuthBootstrapGuard,
    CsrfGuard,
    SessionAuthGuard,
    EmailVerificationService,
    InvitationService,
    PasswordService,
    PasswordExceptionFilter,
    SessionAdministrationService,
    SessionAdministrationFilter,
  ],
  exports: [
    AuthService,
    AuthCookieService,
    CsrfService,
    CsrfGuard,
    SessionAuthGuard,
  ],
})
export class AuthModule {}
