import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import mongoose, { type Connection } from 'mongoose';

@Injectable()
export class AppService {
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
  ) {}

  async getHealth() {
    try {
      const db = this.connection.db;

      if (
        this.connection.readyState !== mongoose.ConnectionStates.connected ||
        !db
      ) {
        throw new Error('MongoDB is not connected');
      }

      await db.admin().ping();

      return {
        status: 'ok',
        service: 'salon-api',
        database: 'connected',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'salon-api',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  }
}

// What we're doing here:
// - @InjectConnection() injects the active Mongoose connection.
// - readyState checks whether Mongoose considers the connection established.
// - db.admin().ping() sends an actual ping to MongoDB.
// - ServiceUnavailableException returns HTTP 503 if the database is unavailable.
// This gives us a meaningful database readiness check rather than simply checking whether the server process is alive.
