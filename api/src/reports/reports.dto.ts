import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  REPORT_OUTCOMES,
  REPORT_REASONS,
  ReportOutcome,
  ReportReason,
} from './report.entity';

export const MAX_REPORTED_MESSAGES = 20;

export class ReportedMessageDto {
  @IsInt()
  id: number;

  /** What the device decrypted. Only used when the server can't read the message itself. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;
}

/** Exactly one of `personId` and `groupId`. */
export class CreateReportDto {
  @IsOptional()
  @IsInt()
  personId?: number;

  @IsOptional()
  @IsInt()
  groupId?: number;

  @IsIn(REPORT_REASONS, { message: 'Choose a reason.' })
  reason: ReportReason;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Keep the details under 500 characters.' })
  note?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_REPORTED_MESSAGES)
  @ValidateNested({ each: true })
  @Type(() => ReportedMessageDto)
  messages?: ReportedMessageDto[];
}

export class CloseReportDto {
  @IsIn(REPORT_OUTCOMES)
  outcome: ReportOutcome;
}
