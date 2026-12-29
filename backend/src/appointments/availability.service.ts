import { Injectable } from '@nestjs/common';
import { AvailabilityReader } from './availability.reader';
import { availabilityDates, type AvailabilityQuery } from './availability.dto';
import { calculateAvailability } from './availability.domain';

@Injectable()
export class AvailabilityService {
  constructor(private readonly reader: AvailabilityReader) {}
  async get(query: AvailabilityQuery) {
    const dates = availabilityDates(query);
    const now = new Date();
    const { business, candidates, occupied } = await this.reader.read(
      query,
      now,
    );
    return calculateAvailability(business, dates, candidates, occupied, now);
  }
}
