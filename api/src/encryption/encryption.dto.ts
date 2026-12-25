import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBase64,
  IsInt,
  IsOptional,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const MAX_ID = 2 ** 31 - 1;
const MAX_UPLOAD = 50;
/** 1,401 bytes in base64. A full upload then still fits in Express's 100 kB body limit. */
const MAX_PACKAGE_LENGTH = 1868;

export class RegisterDeviceDto {
  /** The id this install was given before, to take it back after signing in again. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_ID)
  id?: number;
}

export class UploadKeyPackagesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_UPLOAD)
  @IsBase64({}, { each: true })
  @MinLength(1, { each: true })
  @MaxLength(MAX_PACKAGE_LENGTH, { each: true })
  packages: string[];
}

export class ClaimKeyPackagesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(256)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(MAX_ID, { each: true })
  userIds: number[];
}
