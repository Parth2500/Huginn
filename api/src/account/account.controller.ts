import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { firstValueFrom } from 'rxjs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import {
  IPasswordService,
  PasswordToken,
} from 'src/auth/password.service.interface';
import { clearCookieOptions, sessionCookieName } from 'src/auth/session-cookie';
import { SignInLimiter, TooManySignInsError } from 'src/auth/sign-in-limiter';
import { RequestModel } from 'src/middleware/auth.middleware';
import { usernameKey } from 'src/user/username.policy';
import { DeleteAccountService } from './delete-account.service';
import { ExportService } from './export.service';

/** "Export my data" and "Delete my account" (product-spec.md §7.1). */
@Controller('account')
export class AccountController {
  private readonly logger = new Logger(AccountController.name);
  /** People whose export is being written: one at a time each, as a long history is heavy. */
  private readonly exporting = new Set<number>();

  constructor(
    private readonly exports: ExportService,
    private readonly deletion: DeleteAccountService,
    private readonly limiter: SignInLimiter,
    @Inject(PasswordToken) private readonly passwords: IPasswordService,
  ) {}

  /** Everything Huginn keeps about you, as one JSON file, written out as it is read. */
  @Get('export')
  async export(@Req() req: RequestModel, @Res() res: Response) {
    const { Id: userId } = req.user;
    if (this.exporting.has(userId)) {
      throw new HttpException(
        'Your export is already being made. Wait for it to finish.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.exporting.add(userId);
    try {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="huginn-export-${new Date().toISOString().slice(0, 10)}.json"`,
      );
      // A failure part way breaks the connection, so half a file never passes for a whole one.
      await pipeline(Readable.from(this.exports.write(userId)), res);
    } catch (error) {
      // Leaving the page while it downloads is not a fault.
      if ((error as { code?: string })?.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        this.logger.error(
          `Export for user ${userId} failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
        );
      }
      res.destroy();
    } finally {
      this.exporting.delete(userId);
    }
  }

  /**
   * Deletes the account at once, for good. A signed-in browser isn't enough: it takes the password,
   * or for someone who signs in only through Heimdall, their username typed out.
   */
  @Post('delete')
  @HttpCode(200)
  async delete(
    @Body() body: { password?: unknown; username?: unknown },
    @Req() req: RequestModel,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.confirm(body ?? {}, req, res);
    await this.deletion.delete(req.user.Id);
    res.clearCookie(sessionCookieName(), clearCookieOptions());
    return { deleted: true };
  }

  /** 403, not 401: the session is fine, and the app would take a 401 as signed out. */
  private async confirm(
    body: { password?: unknown; username?: unknown },
    req: RequestModel,
    res: Response,
  ) {
    const { email, password } = await this.deletion.credentials(req.user.Id);
    if (!password) {
      const typed = typeof body.username === 'string' ? body.username : '';
      if (usernameKey(typed) !== usernameKey(req.user.username)) {
        throw new ForbiddenException("That isn't your username.");
      }
      return;
    }
    // Counts with sign-ins, so this can't be used to guess the password either.
    const account = email ?? `user:${req.user.Id}`;
    const address = req.ip ?? '';
    try {
      this.limiter.attempt(account, address);
    } catch (error) {
      if (error instanceof TooManySignInsError) {
        res.setHeader('Retry-After', error.retryAfter);
      }
      throw error;
    }
    const typed = typeof body.password === 'string' ? body.password : '';
    if (
      !(await firstValueFrom(this.passwords.validatePassword(typed, password)))
    ) {
      throw new ForbiddenException("That password isn't right.");
    }
    this.limiter.succeeded(account, address);
  }
}
