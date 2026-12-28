import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CatalogueId, CatalogueQuery } from '../services/catalogue.dto';
import { catalogueSlug } from '../services/service.schema';
import { staffProfileStatuses } from './staff-profile.schema';

const present = () =>
  ValidateIf((_object, value: unknown) => value !== undefined);
const trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

export class StaffFields {
  @present()
  @trim()
  @IsString()
  @Length(2, 120)
  displayName?: string;
  @present()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Length(2, 80)
  @Matches(catalogueSlug)
  slug?: string;
  @present()
  @trim()
  @IsString()
  @MaxLength(2000)
  bio?: string;
  @present()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @Length(1, 80, { each: true })
  specialties?: string[];
  @ValidateIf((_object, value: unknown) => value != null)
  @IsString()
  @MaxLength(2048)
  imageUrl?: string | null;
  @present()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  sortOrder?: number;
}

export class StaffPatch extends StaffFields {
  @present()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: 'ACTIVE' | 'INACTIVE';
}

export class StaffQuery extends CatalogueQuery {
  @present()
  @IsIn(staffProfileStatuses)
  status?: (typeof staffProfileStatuses)[number];
}

export class StaffAssignmentParams extends CatalogueId {
  @IsMongoId()
  serviceId!: string;
}

export class StaffAssignmentInput {
  @IsInt()
  @Min(15)
  @Max(480)
  durationMinutes!: number;
  @present()
  @IsBoolean()
  isActive?: boolean;
}

export class PublicSlug {
  @IsString()
  @Length(2, 80)
  @Matches(catalogueSlug)
  slug!: string;
}
