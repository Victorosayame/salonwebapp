import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { authError } from '../auth/auth.errors';
import { localDateStamp } from '../scheduling/working-time';

export const invalidAvailability = () =>
  authError(400, 'INVALID_AVAILABILITY_INPUT', 'Invalid availability request.');
export class AvailabilityQuery {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',') : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(16)
  @IsMongoId({ each: true })
  serviceIds!: string[];
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fromDate!: string;
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  toDate!: string;
  @IsOptional()
  @IsMongoId()
  staffProfileId?: string;
  @IsOptional()
  @IsIn(['ANY'])
  staffSelection?: 'ANY';
}
export function availabilityDates(query: AvailabilityQuery): string[] {
  if (Boolean(query.staffProfileId) === Boolean(query.staffSelection))
    throw invalidAvailability();
  const from = localDateStamp(query.fromDate),
    to = localDateStamp(query.toDate);
  if (
    from === undefined ||
    to === undefined ||
    to < from ||
    to - from >= 31 * 86400000
  )
    throw authError(
      400,
      'INVALID_DATE_RANGE',
      'Choose between one and 31 local dates.',
    );
  return Array.from({ length: (to - from) / 86400000 + 1 }, (_, i) =>
    new Date(from + i * 86400000).toISOString().slice(0, 10),
  );
}
