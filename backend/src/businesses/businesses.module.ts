import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';

import { BusinessRepository } from './business.repository';
import { Business, BusinessSchema } from './business.schema';
import { PublicBusinessController } from './public-business.controller';
import { PublicBusinessService } from './public-business.service';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: Business.name, schema: BusinessSchema },
    ]),
  ],
  controllers: [PublicBusinessController],
  providers: [BusinessRepository, PublicBusinessService],
  exports: [MongooseModule, BusinessRepository],
})
export class BusinessesModule {}
