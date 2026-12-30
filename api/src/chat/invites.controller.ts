import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  Delete,
  ExceptionFilter,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UseFilters,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { RequestModel } from 'src/middleware/auth.middleware';
import { RateLimited } from 'src/rate-limits/rate-limit.guard';
import { ChatRuleError } from './chats.service';
import { InviteGoneError, InvitesService } from './invites.service';

/** A broken rule is a 400 and a dead link a 404, each with a sentence fit to show. */
@Catch(ChatRuleError, InviteGoneError)
class RuleFilter extends BaseExceptionFilter implements ExceptionFilter {
  catch(error: Error, host: ArgumentsHost) {
    super.catch(
      error instanceof InviteGoneError
        ? new NotFoundException(error.message)
        : new BadRequestException({
            message: error.message,
            code: (error as ChatRuleError).code,
          }),
      host,
    );
  }
}

/** A group's invite links and the people waiting to join: for its admins. */
@Controller('chats/:chatId')
@UseFilters(RuleFilter)
export class GroupInvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Get('invites')
  list(
    @Param('chatId', ParseIntPipe) chatId: number,
    @Req() req: RequestModel,
  ) {
    return this.invites.list(req.user.Id, chatId);
  }

  @Post('invites')
  create(
    @Param('chatId', ParseIntPipe) chatId: number,
    @Body() body: Record<string, unknown>,
    @Req() req: RequestModel,
  ) {
    return this.invites.create(req.user.Id, chatId, body ?? {});
  }

  @Delete('invites/:id')
  @HttpCode(204)
  revoke(
    @Param('chatId', ParseIntPipe) chatId: number,
    @Param('id', ParseIntPipe) id: number,
    @Req() req: RequestModel,
  ) {
    return this.invites.revoke(req.user.Id, chatId, id);
  }

  @Post('join-requests/:userId')
  @HttpCode(204)
  accept(
    @Param('chatId', ParseIntPipe) chatId: number,
    @Param('userId', ParseIntPipe) userId: number,
    @Req() req: RequestModel,
  ) {
    return this.invites.decide(req.user.Id, chatId, userId, true);
  }

  @Delete('join-requests/:userId')
  @HttpCode(204)
  decline(
    @Param('chatId', ParseIntPipe) chatId: number,
    @Param('userId', ParseIntPipe) userId: number,
    @Req() req: RequestModel,
  ) {
    return this.invites.decide(req.user.Id, chatId, userId, false);
  }
}

/** Where a link leads: the preview card, and joining. */
@Controller('invites/:code')
@UseFilters(RuleFilter)
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Get()
  preview(@Param('code') code: string, @Req() req: RequestModel) {
    return this.invites.preview(req.user.Id, code);
  }

  @Post('join')
  @HttpCode(200)
  @RateLimited('join')
  join(@Param('code') code: string, @Req() req: RequestModel) {
    return this.invites.join(req.user.Id, code);
  }
}
