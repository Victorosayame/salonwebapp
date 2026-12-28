import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsObject,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DepositAmountType } from '../core/core.enums';
import {
  catalogueSlug,
  ServiceDeposit,
  serviceDepositModes,
} from './service.schema';

const optional = () =>
  ValidateIf((_object, value: unknown) => value !== undefined);
const nullable = () => ValidateIf((_object, value: unknown) => value != null);
const trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

class IdentityDto {
  @optional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Length(2, 80)
  @Matches(catalogueSlug)
  slug?: string;

  @optional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  sortOrder?: number;

  @optional()
  @IsBoolean()
  isActive?: boolean;
}

export class CategoryDto extends IdentityDto {
  @optional()
  @trim()
  @IsString()
  @Length(2, 80)
  name?: string;

  @optional()
  @trim()
  @IsString()
  @MaxLength(500)
  description?: string;
}

class DepositDto implements ServiceDeposit {
  @IsIn(serviceDepositModes)
  mode!: ServiceDeposit['mode'];

  @nullable()
  @IsIn(Object.values(DepositAmountType))
  amountType!: DepositAmountType | null;

  @nullable()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  amountValue!: number | null;
}

export class ServiceDto extends IdentityDto {
  @optional()
  @trim()
  @IsString()
  @Length(2, 120)
  name?: string;

  @optional()
  @trim()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @optional()
  @IsMongoId()
  categoryId?: string;

  @optional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  priceKobo?: number;

  @optional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  bufferBeforeMinutes?: number;

  @optional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  bufferAfterMinutes?: number;

  @optional()
  @IsArray()
  @ArrayMaxSize(8)
  @ArrayUnique()
  @IsString({ each: true })
  imageUrls?: string[];

  @optional()
  @IsObject()
  @ValidateNested()
  @Type(() => DepositDto)
  depositPolicy?: DepositDto;
}

export class CatalogueQuery {
  @optional()
  @IsIn(['true', 'false'])
  isActive?: string;

  @optional()
  @IsString()
  @MaxLength(256)
  cursor?: string;

  @optional()
  @Matches(/^(?:[1-9][0-9]?|100)$/)
  limit?: string;
}

export class ServiceQuery extends CatalogueQuery {
  @optional()
  @IsMongoId()
  categoryId?: string;
}

export class CatalogueId {
  @IsMongoId()
  id!: string;
}
