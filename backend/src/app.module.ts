import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { resolve } from 'path';

import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: resolve(__dirname, '../../.env'),
    }),

    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const uri = configService.get<string>('MONGODB_URI');

        if (!uri) {
          throw new Error('MONGODB_URI is not configured');
        }

        return {
          uri,
          serverSelectionTimeoutMS: 10000,
          maxPoolSize: 10,
        };
      },
    }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

//This makes configuration available throughout our backend without importing ConfigModule into every feature module.

//Why are we using forRootAsync()?, This allows NestJS to retrieve the MongoDB connection string from ConfigService instead of hardcoding it.

//The configuration also:
// - Sets a 10-second server selection timeout.
// - Limits the connection pool to 10 connections.
// - Keeps database configuration separate from application logic.
// Notice the resolve(__dirname, '../../.env') configuration. This ensures NestJS can find the root .env file when running from the backend workspace, both during development and from the compiled dist directory.
