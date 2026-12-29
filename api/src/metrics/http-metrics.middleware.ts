import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service';

/**
 * Times every API request. The label is the route's pattern (`/api/users/:id`), never the address
 * asked for; a request stopped before it reached a route, such as one with no session, is `none`.
 */
@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction) {
    if (this.metrics.enabled) {
      const start = performance.now();
      res.once('finish', () => {
        const { path } = (req.route ?? {}) as { path?: unknown };
        this.metrics.responded(
          req.method,
          typeof path === 'string' ? path : 'none',
          res.statusCode,
          (performance.now() - start) / 1000,
        );
      });
    }
    next();
  }
}
