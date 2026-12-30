import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsMongoId,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';

export class BookingIntentInput {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(16)
  @IsMongoId({ each: true })
  serviceIds!: string[];
  @IsOptional() @IsMongoId() staffProfileId?: string;
  @IsOptional() @IsIn(['ANY']) staffSelection?: 'ANY';
  @IsString()
  @Length(20, 40)
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?(?:Z|[+-]\d{2}:\d{2})$/)
  startAt!: string;
}
export class GuestContact {
  @IsString() @Length(1, 120) name!: string;
  @IsString() @Length(8, 24) phone!: string;
  @IsOptional() @IsEmail() @Length(3, 254) email?: string;
}
export class CreateBookingInput {
  @IsObject()
  @ValidateNested()
  @Type(() => GuestContact)
  customer!: GuestContact;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BookingIntentInput)
  intent?: BookingIntentInput;
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9-]{24,64}$/)
  reservationId?: string;
}
export class StaffBookingInput extends CreateBookingInput {
  @IsIn(['STAFF', 'WALK_IN']) source!: 'STAFF' | 'WALK_IN';
  @IsOptional()
  @IsIn(['CUSTOMER_REQUEST', 'WALK_IN'])
  overrideReasonCode?: string;
}
