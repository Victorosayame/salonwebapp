import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { statuses, type AppointmentStatus } from './appointment.domain';

export const cancellationReasons = [
  'CUSTOMER_REQUEST',
  'BUSINESS_UNAVAILABLE',
  'DEPOSIT_NOT_RECEIVED',
  'STAFF_UNAVAILABLE',
  'MANAGER_EXCEPTION',
] as const;
export class AppointmentStatusInput {
  @IsIn(statuses) status!: AppointmentStatus;
  @IsOptional() @IsIn(cancellationReasons) reasonCode?: string;
  @IsOptional() @IsIn(['MANAGER_EXCEPTION']) overrideReasonCode?: string;
}
export class AppointmentRescheduleInput {
  @IsOptional() @IsMongoId() staffProfileId?: string;
  @IsOptional()
  @IsString()
  @Length(20, 40)
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?(?:Z|[+-]\d{2}:\d{2})$/)
  startAt?: string;
  @IsOptional() @IsIn(['MANAGER_EXCEPTION']) overrideReasonCode?: string;
}
export class AppointmentListQuery {
  @IsOptional() @IsIn(statuses) status?: AppointmentStatus;
  @IsOptional() @IsMongoId() staffProfileId?: string;
  @IsOptional()
  @IsString()
  @Length(20, 40)
  @IsISO8601({ strict: true, strictSeparator: true })
  from?: string;
  @IsOptional()
  @IsString()
  @Length(20, 40)
  @IsISO8601({ strict: true, strictSeparator: true })
  to?: string;
  @IsOptional() @IsIn(['true', 'false']) needsReview?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @Length(1, 1024) cursor?: string;
}
