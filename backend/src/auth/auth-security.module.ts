import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { authModels } from './auth.schemas';
import { AuthorizationInvalidation } from './authorization-invalidation';
import { DisabledAuthMail, OnboardingMail } from './onboarding-mail';
import { PasswordAudit } from './password-audit';
import { ResendAuthMail } from './resend-auth-mail';
import { SecurityNotices } from './security-notices';

@Module({
  imports: [ConfigModule, MongooseModule.forFeature(authModels)],
  providers: [
    PasswordAudit,
    SecurityNotices,
    AuthorizationInvalidation,
    {
      provide: OnboardingMail,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        config.get('AUTH_EMAIL_PROVIDER') === 'resend'
          ? new ResendAuthMail(
              config.getOrThrow('AUTH_EMAIL_FROM'),
              config.getOrThrow('RESEND_API_KEY'),
            )
          : new DisabledAuthMail(),
    },
  ],
  exports: [
    MongooseModule,
    PasswordAudit,
    SecurityNotices,
    AuthorizationInvalidation,
    OnboardingMail,
  ],
})
export class AuthSecurityModule {}
