import type { ClientSession, Connection } from 'mongoose';

export async function runTransactionWithRetry<T>(
  connection: Connection,
  work: (session: ClientSession) => Promise<T>,
  options?: { timeoutMS: number },
): Promise<T> {
  const session = await connection.startSession();
  try {
    // The driver retries transient work and retries ambiguous commits separately.
    return await session.withTransaction(() => work(session), options);
  } finally {
    await session.endSession();
  }
}
