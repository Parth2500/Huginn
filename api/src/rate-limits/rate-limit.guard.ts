import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
  UseGuards,
  applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { addressKey } from './address';
import { LimitName, RateLimitError, RateLimiter } from './rate-limiter';

const LIMIT = 'rate-limit';

/** Limits a route per signed-in person, or per address when nobody is signed in: 429 with Retry-After. */
export const RateLimited = (name: LimitName) =>
  applyDecorators(SetMetadata(LIMIT, name), UseGuards(RateLimitGuard));

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly limiter: RateLimiter,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: { Id: number } }>();
    try {
      this.limiter.take(
        this.reflector.get<LimitName>(LIMIT, context.getHandler()),
        req.user?.Id ?? addressKey(req.ip ?? ''),
      );
      return true;
    } catch (error) {
      if (!(error instanceof RateLimitError)) {
        throw error;
      }
      http.getResponse<Response>().setHeader('Retry-After', error.retryAfter);
      throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
