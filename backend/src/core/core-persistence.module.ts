import { Module } from '@nestjs/common';
import { AuthSecurityModule } from '../auth/auth-security.module';

import { BusinessesModule } from '../businesses/businesses.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { UsersModule } from '../users/users.module';
import { BusinessProvisioningService } from './business-provisioning.service';
import { OwnershipLifecycleService } from './ownership-lifecycle.service';

@Module({
  imports: [
    BusinessesModule,
    UsersModule,
    MembershipsModule,
    AuthSecurityModule,
  ],
  providers: [BusinessProvisioningService, OwnershipLifecycleService],
  exports: [
    BusinessesModule,
    UsersModule,
    MembershipsModule,
    BusinessProvisioningService,
    OwnershipLifecycleService,
  ],
})
export class CorePersistenceModule {}
