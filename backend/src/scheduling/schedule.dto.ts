import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { dailyIntervalLimit, dateExceptionLimit } from './working-time';
import type { StaffException } from './working-time';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

class IntervalDto {
  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  start!: string;
  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  end!: string;
}

class DayDto {
  @IsInt()
  @Min(1)
  @Max(7)
  isoWeekday!: number;
  @IsArray()
  @ArrayMaxSize(dailyIntervalLimit)
  @ValidateNested({ each: true })
  @Type(() => IntervalDto)
  intervals!: IntervalDto[];
}

class DateRuleDto {
  @IsString()
  @Matches(datePattern)
  date!: string;
  @IsArray()
  @ArrayMaxSize(dailyIntervalLimit)
  @ValidateNested({ each: true })
  @Type(() => IntervalDto)
  intervals!: IntervalDto[];
}

class StaffExceptionDto extends DateRuleDto {
  @IsIn(['DAY_OFF', 'CUSTOM_HOURS', 'TIME_OFF'])
  kind!: StaffException['kind'];
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(240)
  reason?: string;
}

export class BusinessHoursDto {
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => DayDto)
  openingHours!: DayDto[];
  @IsArray()
  @ArrayMaxSize(dateExceptionLimit)
  @ValidateNested({ each: true })
  @Type(() => DateRuleDto)
  closures!: DateRuleDto[];
}

export class ReplaceScheduleDto {
  @IsString()
  @MaxLength(80)
  timezone!: string;
  @IsString()
  @Matches(datePattern)
  effectiveFromLocalDate!: string;
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => DayDto)
  weeklyRules!: DayDto[];
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => DayDto)
  breaks!: DayDto[];
  @IsArray()
  @ArrayMaxSize(dateExceptionLimit)
  @ValidateNested({ each: true })
  @Type(() => StaffExceptionDto)
  exceptions!: StaffExceptionDto[];
}
