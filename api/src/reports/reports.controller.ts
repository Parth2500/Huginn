import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { RequestModel } from 'src/middleware/auth.middleware';
import { RateLimited } from 'src/rate-limits/rate-limit.guard';
import { CloseReportDto, CreateReportDto } from './reports.dto';
import { ReportsService } from './reports.service';

/** Reports to this server's moderators, and the moderators' list (product-spec.md §5.3). */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @HttpCode(204)
  @RateLimited('report')
  create(@Req() req: RequestModel, @Body() body: CreateReportDto) {
    return this.reports.create(req.user.Id, body);
  }

  @Get('access')
  access(@Req() req: RequestModel) {
    return this.reports.access(req.user.Id);
  }

  @Get()
  list(
    @Req() req: RequestModel,
    @Query('closed') closed?: string,
    @Query('before') before?: string,
  ) {
    return this.reports.list(
      req.user.Id,
      closed === 'true',
      Math.floor(Number(before)) || undefined,
    );
  }

  @Post(':id/close')
  @HttpCode(204)
  close(
    @Req() req: RequestModel,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CloseReportDto,
  ) {
    return this.reports.close(req.user.Id, id, body.outcome);
  }
}
