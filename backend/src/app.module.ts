import { BookingModule } from './appointments/booking.module';
import { PaymentsModule } from './payments/payments.module';
import { AvailabilityModule } from './appointments/availability.module';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { resolve } from 'path';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { CorePersistenceModule } from './core/core-persistence.module';
import { validateEnvironment } from './database/environment';
import { CatalogueModule } from './services/catalogue.module';
import { StaffModule } from './staff/staff.module';
import { SchedulingModule } from './scheduling/scheduling.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: resolve(__dirname, '../../.env'),
      validate: validateEnvironment,
    }),

    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        return {
          uri: configService.getOrThrow<string>('MONGODB_URI'),
          serverSelectionTimeoutMS: configService.getOrThrow<number>(
            'MONGODB_SERVER_SELECTION_TIMEOUT_MS',
          ),
          maxPoolSize: 10,
          autoIndex: configService.getOrThrow<boolean>('MONGODB_AUTO_INDEX'),
          autoCreate: false,
          retryAttempts: 1,
          // Sanitize before Nest's retry logger receives the driver error.
          lazyConnection: true,
          connectionFactory: async (connection: Connection) => {
            try {
              return await connection.asPromise();
            } catch {
              await connection.close().catch(() => undefined);
              throw new Error('MongoDB connection failed.');
            }
          },
        };
      },
    }),
    CorePersistenceModule,
    AuthModule,
    CatalogueModule,
    StaffModule,
    SchedulingModule,
    AvailabilityModule,
    BookingModule,
    PaymentsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
