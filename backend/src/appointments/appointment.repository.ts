import type {
  InferSchemaType,
  Model,
  ClientSession,
  Connection,
  Types,
} from 'mongoose';
import { AppointmentSchema } from './appointment.schema';
import { ReservationSchema } from './reservation.schema';

/** Internal persistence boundary. Callers own authorization, fences and transactions. */
export class AppointmentRepository {
  readonly appointments: Model<InferSchemaType<typeof AppointmentSchema>>;
  readonly reservations: Model<InferSchemaType<typeof ReservationSchema>>;
  constructor(private readonly connection: Connection) {
    this.appointments = connection.model('Appointment', AppointmentSchema);
    this.reservations = connection.model('SlotReservation', ReservationSchema);
  }
  find(businessId: Types.ObjectId, id: Types.ObjectId, session: ClientSession) {
    return this.appointments.findOne({ businessId, _id: id }).session(session);
  }
  reclaimExpiredHolds(
    businessId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ) {
    if (!session.inTransaction()) throw new Error('A transaction is required');
    return this.reservations.deleteMany(
      { businessId, state: 'HOLD', expiresAt: { $lte: now } },
      { session },
    );
  }
  async assertParticipants(
    businessId: Types.ObjectId,
    profileId: Types.ObjectId,
    serviceIds: Types.ObjectId[],
    customerUserId: Types.ObjectId | null,
    session: ClientSession,
  ) {
    if (!session.inTransaction()) throw new Error('A transaction is required');
    const db = this.connection.db!;
    const profile = await db
      .collection('staffProfiles')
      .findOne({ _id: profileId, businessId }, { session });
    const services = await db
      .collection('services')
      .countDocuments({ businessId, _id: { $in: serviceIds } }, { session });
    const customer =
      !customerUserId ||
      (await db.collection('memberships').findOne(
        {
          businessId,
          userId: customerUserId,
          roles: 'CUSTOMER',
          status: 'ACTIVE',
        },
        { session },
      ));
    if (
      !profile ||
      services !== new Set(serviceIds.map(String)).size ||
      !customer
    )
      throw new Error('Invalid tenant participants');
  }
}
