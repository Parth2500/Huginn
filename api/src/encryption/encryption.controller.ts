import {
  Body,
  Controller,
  HttpCode,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { RequestModel } from 'src/middleware/auth.middleware';
import { TooManyClaimsError } from './claim-limiter';
import {
  ClaimKeyPackagesDto,
  RegisterDeviceDto,
  UploadKeyPackagesDto,
} from './encryption.dto';
import { EncryptionService } from './encryption.service';

/** Devices and one-time keys for end-to-end encryption (architecture.md §7). */
@Controller('encryption')
export class EncryptionController {
  constructor(private readonly encryption: EncryptionService) {}

  /** Answers with the device's id, which the app keeps, and how many key packages are left. */
  @Put('device')
  register(@Req() req: RequestModel, @Body() body: RegisterDeviceDto) {
    return this.encryption.register(req.user.Id, req.session.id, body.secret);
  }

  @Post('key-packages')
  @HttpCode(200)
  upload(@Req() req: RequestModel, @Body() body: UploadKeyPackagesDto) {
    return this.encryption.upload(req.session.id, body.packages);
  }

  @Post('key-packages/claim')
  @HttpCode(200)
  async claim(
    @Req() req: RequestModel,
    @Body() body: ClaimKeyPackagesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return {
        devices: await this.encryption.claim(
          req.user.Id,
          req.session.id,
          body.userIds,
        ),
      };
    } catch (error) {
      if (error instanceof TooManyClaimsError) {
        res.setHeader('Retry-After', error.retryAfter);
      }
      throw error;
    }
  }
}
