import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CorePersistenceModule } from '../core/core-persistence.module';
import { CatalogueModule } from '../services/catalogue.module';
import { DirectoryService } from './directory.service';
import { DirectoryController, StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [AuthModule, CorePersistenceModule, CatalogueModule],
  controllers: [StaffController, DirectoryController],
  providers: [StaffService, DirectoryService],
})
export class StaffModule {}
