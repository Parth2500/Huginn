import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createServer, Server as HttpServer } from 'http';
import { AddressInfo } from 'net';
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from '@prometheus-io/client';
import type { Server } from 'socket.io';
import { DataSource } from 'typeorm';
import { PushOutcome } from 'src/notifications/push-sender';
import { IUser } from 'src/user/entities/user.interface';

const SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
/** What a query does, by its first word. Anything else is `other`, so the label stays small. */
const QUERY_KINDS = new Set(['select', 'insert', 'update', 'delete', 'with']);

/** How a realtime request ended: `refused` is a rule saying no, `error` is Huginn's own fault. */
export type RequestOutcome = 'ok' | 'refused' | 'error';

/**
 * Metrics in Prometheus's format (docs/huginn/architecture.md §13), off unless METRICS_PORT is
 * set. They are served on a port of their own, never under /api, so the public address can't
 * reach them. Labels never hold ids, names or message content: only fixed words, event names and
 * route patterns.
 */
@Injectable()
export class MetricsService implements OnApplicationBootstrap, OnModuleDestroy {
  readonly enabled = Boolean(process.env.METRICS_PORT);
  /** Set by the gateway, which owns the realtime server. */
  realtime: () => Server | undefined = () => undefined;

  private readonly logger = new Logger(MetricsService.name);
  private readonly registry = new Registry();
  private listener?: HttpServer;

  private readonly requests = new Histogram({
    name: 'huginn_realtime_request_seconds',
    help: 'Time to answer a realtime request. For message.send this includes handing the message to every connected recipient.',
    labelNames: ['event', 'outcome'],
    buckets: SECONDS,
    registers: [this.registry],
  });
  private readonly http = new Histogram({
    name: 'huginn_http_request_seconds',
    help: 'Time to answer an HTTP request, by route pattern.',
    labelNames: ['method', 'route', 'status'],
    buckets: SECONDS,
    registers: [this.registry],
  });
  private readonly queries = new Histogram({
    name: 'huginn_db_query_seconds',
    help: 'Time Postgres took to answer a query, without waiting for a connection.',
    labelNames: ['kind'],
    buckets: [0.001, 0.0025, ...SECONDS],
    registers: [this.registry],
  });
  private readonly queryErrors = new Counter({
    name: 'huginn_db_query_errors_total',
    help: 'Queries that failed.',
    labelNames: ['kind'],
    registers: [this.registry],
  });
  private readonly pushes = new Counter({
    name: 'huginn_pushes_total',
    help: 'Notifications handed to a push service, by channel (web or android) and outcome.',
    labelNames: ['channel', 'outcome'],
    registers: [this.registry],
  });

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    if (this.enabled) {
      this.addGauges();
      collectDefaultMetrics({ register: this.registry });
    }
  }

  /** Where the metrics are served, once they are. */
  get port(): number | undefined {
    return (this.listener?.address() as AddressInfo | null)?.port;
  }

  async onApplicationBootstrap() {
    if (!this.enabled) {
      return;
    }
    this.dataSource.subscribers.push({
      afterQuery: ({ query, success, executionTime }) => {
        const word = /^\s*(\w+)/.exec(query)?.[1].toLowerCase();
        const kind = QUERY_KINDS.has(word) ? word : 'other';
        if (success) {
          this.queries.observe({ kind }, executionTime / 1000);
        } else {
          this.queryErrors.inc({ kind });
        }
      },
    });
    await this.listen();
  }

  async onModuleDestroy() {
    const { listener } = this;
    if (listener?.listening) {
      await new Promise((closed) => {
        listener.close(closed);
        listener.closeAllConnections();
      });
    }
  }

  answered(event: string, outcome: RequestOutcome, seconds: number) {
    this.requests.observe({ event, outcome }, seconds);
  }

  responded(method: string, route: string, status: number, seconds: number) {
    this.http.observe({ method, route, status }, seconds);
  }

  pushed(channel: 'web' | 'android', outcome: PushOutcome) {
    this.pushes.inc({ channel, outcome });
  }

  /** Read when someone asks for the metrics, so they cost nothing in between. */
  private addGauges() {
    const gauge = (name: string, help: string, read: () => number) =>
      new Gauge({
        name,
        help,
        registers: [this.registry],
        collect() {
          this.set(read());
        },
      });
    const signedIn = () =>
      [...(this.realtime()?.sockets.sockets.values() ?? [])]
        .filter((socket) => !socket.data?.quiet)
        .map((socket) => (socket.data?.user as IUser | undefined)?.Id)
        .filter((id) => id !== undefined);
    gauge(
      'huginn_connected_sockets',
      'Signed-in realtime connections, without phones that a push woke for a moment.',
      () => signedIn().length,
    );
    gauge(
      'huginn_people_online',
      'People with at least one such connection.',
      () => new Set(signedIn()).size,
    );
    const pool = () =>
      (
        this.dataSource.driver as unknown as {
          master?: Record<'totalCount' | 'idleCount' | 'waitingCount', number>;
        }
      ).master;
    gauge(
      'huginn_db_connections',
      'Open connections to Postgres.',
      () => pool()?.totalCount ?? 0,
    );
    gauge(
      'huginn_db_connections_idle',
      'Open connections to Postgres that nobody is using.',
      () => pool()?.idleCount ?? 0,
    );
    gauge(
      'huginn_db_waiting',
      'Queries waiting for a free connection. Above zero for long means the pool is too small.',
      () => pool()?.waitingCount ?? 0,
    );
  }

  /** Not being able to serve metrics is logged, and never stops the chat. */
  private listen() {
    const host = process.env.METRICS_HOST || '127.0.0.1';
    this.listener = createServer((req, res) => {
      if (req.method !== 'GET' || req.url !== '/metrics') {
        res.writeHead(404).end();
        return;
      }
      this.registry.metrics().then(
        (text) =>
          res
            .writeHead(200, { 'content-type': this.registry.contentType })
            .end(text),
        (error: Error) => {
          this.logger.error(`Collecting metrics failed: ${error.message}`);
          res.writeHead(500).end();
        },
      );
    });
    return new Promise<void>((done) => {
      this.listener.on('error', (error) => {
        this.logger.error(`Metrics are not available: ${error.message}`);
        done();
      });
      this.listener.listen(Number(process.env.METRICS_PORT), host, () => {
        this.logger.log(`Metrics at http://${host}:${this.port}/metrics`);
        done();
      });
    });
  }
}
