import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { MembershipRepository } from './membership.repository';
import { Membership, MembershipSchema } from './membership.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Membership.name, schema: MembershipSchema },
    ]),
  ],
  providers: [MembershipRepository],
  exports: [MongooseModule, MembershipRepository],
})
export class MembershipsModule {}
