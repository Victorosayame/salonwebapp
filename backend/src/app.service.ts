import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';
import { probeTransactions } from './database/migration-record';

@Injectable()
export class AppService implements OnModuleInit {
  private transactionReady = false;
  private readonly logger = new Logger(AppService.name);
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  async onModuleInit() {
    try {
      await probeTransactions(this.connection);
      this.transactionReady = true;
    } catch {
      this.logger.warn('MongoDB transaction readiness probe failed.');
    }
  }

  getLiveness() {
    return {
      status: 'ok',
      service: 'salon-api',
      timestamp: new Date().toISOString(),
    };
  }

  async getHealth() {
    try {
      const db = this.connection.db;

      if (
        this.connection.readyState !== mongoose.ConnectionStates.connected ||
        !db
      ) {
        throw new Error('MongoDB is not connected');
      }

      await db.admin().ping({ timeoutMS: 5_000 });
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'salon-api',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }

    const readiness = { ...this.getLiveness(), database: 'connected' };
    if (!this.transactionReady) {
      throw new ServiceUnavailableException({ ...readiness, status: 'error' });
    }
    return readiness;
  }
}
