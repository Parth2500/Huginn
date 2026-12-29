import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MetricsService } from './metrics.service';
import { RealtimeMetricsInterceptor } from './realtime-metrics.interceptor';

@Global()
@Module({
  providers: [
    MetricsService,
    { provide: APP_INTERCEPTOR, useClass: RealtimeMetricsInterceptor },
  ],
  exports: [MetricsService],
})
export class MetricsModule {}
