import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { tap } from 'rxjs';
import { Ack } from 'src/chat/chat.types';
import { MetricsService } from './metrics.service';

/** Times every realtime request, by event name. */
@Injectable()
export class RealtimeMetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler<Ack<object> | undefined>,
  ) {
    if (!this.metrics.enabled || context.getType() !== 'ws') {
      return next.handle();
    }
    const event = context.switchToWs().getPattern();
    const start = performance.now();
    return next.handle().pipe(
      tap((ack) => {
        // `typing` answers nothing.
        const outcome =
          !ack || ack.ok === true
            ? 'ok'
            : ack.code === 'failed'
              ? 'error'
              : 'refused';
        this.metrics.answered(
          event,
          outcome,
          (performance.now() - start) / 1000,
        );
      }),
    );
  }
}
