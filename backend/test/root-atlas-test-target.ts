import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import mongoose, { type Connection } from 'mongoose';

export const rootAtlasTestDatabase = 'salon_test_001';

export function rootAtlasUri(envFile: string): string {
  let uri: string | undefined;
  try {
    uri = parseEnv(envFile).MONGODB_URI;
    if (!uri?.startsWith('mongodb+srv://')) throw new Error();
    const client = new mongoose.mongo.MongoClient(uri);
    if (client.options.dbName === rootAtlasTestDatabase) throw new Error();
  } catch {
    throw new Error(
      'Root .env must contain a valid Atlas MONGODB_URI for a database other than salon_test_001.',
    );
  }
  return uri;
}

export function openRootAtlasConnection(): Connection {
  let envFile: string;
  try {
    // The npm workspace test command runs with backend/ as its working directory.
    envFile = readFileSync(resolve(process.cwd(), '../.env'), 'utf8');
  } catch {
    throw new Error('Could not read the repository root .env file.');
  }
  const uri = rootAtlasUri(envFile);
  try {
    return mongoose.createConnection(uri, {
      autoIndex: false,
      autoCreate: false,
    });
  } catch {
    throw new Error('Could not initialize MongoDB from the root .env.');
  }
}
