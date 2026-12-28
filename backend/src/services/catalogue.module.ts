import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { BusinessesModule } from '../businesses/businesses.module';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';
import {
  CatalogueServiceRecord,
  CatalogueServiceSchema,
} from './service.schema';

@Module({
  imports: [
    AuthModule,
    BusinessesModule,
    MongooseModule.forFeature([
      { name: CatalogueServiceRecord.name, schema: CatalogueServiceSchema },
    ]),
  ],
  controllers: [CatalogueController],
  providers: [CatalogueService],
})
export class CatalogueModule {}
