import { Controller, Get, Query, Req } from '@nestjs/common';
import { RequestModel } from 'src/middleware/auth.middleware';
import { RateLimited } from 'src/rate-limits/rate-limit.guard';
import { ChatsService } from './chats.service';

/** Grouped search for the search page: contacts, groups and new people (product-spec §2.1). */
@Controller('search')
export class SearchController {
  constructor(private readonly chats: ChatsService) {}

  @Get()
  @RateLimited('search')
  search(
    @Query('q') q = '',
    @Query('limit') limit = '',
    @Req() req: RequestModel,
  ) {
    // "Show all" asks for more; the page size is capped so one request stays cheap.
    const size = Math.min(Math.max(Math.floor(Number(limit)) || 5, 1), 50);
    return this.chats.search(req.user.Id, String(q), size);
  }
}
