import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RateLimitsModule } from 'src/rate-limits/rate-limits.module';
import { Moderator, Report } from './report.entity';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [TypeOrmModule.forFeature([Report, Moderator]), RateLimitsModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
