import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { dataSourceOptions } from './database/data-source';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AppServiceToken } from './app.service.interface';
import { UserModule } from './user/user.module';
import { AuthModule } from './auth/auth.module';
import { AuthMiddleWare } from './middleware/auth.middleware';
import { OriginMiddleware } from './middleware/origin.middleware';
import { ChatModule } from './chat/chat.module';
import { AccountModule } from './account/account.module';
import { ReportsModule } from './reports/reports.module';
import { EncryptionModule } from './encryption/encryption.module';
import { HttpMetricsMiddleware } from './metrics/http-metrics.middleware';
import { MetricsModule } from './metrics/metrics.module';

const modules = [
  UserModule,
  AuthModule,
  ChatModule,
  EncryptionModule,
  AccountModule,
  ReportsModule,
  MetricsModule,
];

const providers = [
  { provide: AppServiceToken, useClass: AppService },
  AuthMiddleWare,
];

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({ ...dataSourceOptions, autoLoadEntities: true }),
    ...modules,
  ],
  controllers: [AppController],
  providers: [...providers],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // First, so it also counts what the next two refuse.
    consumer.apply(HttpMetricsMiddleware).forRoutes('');
    consumer.apply(OriginMiddleware).forRoutes('');
    consumer
      .apply(AuthMiddleWare)
      .exclude(
        { path: '/auth/register', method: RequestMethod.POST },
        { path: '/auth/login', method: RequestMethod.POST },
        { path: '/auth/logout', method: RequestMethod.POST },
        { path: '/auth/providers', method: RequestMethod.GET },
        { path: '/auth/heimdall/start', method: RequestMethod.GET },
        { path: '/auth/heimdall/callback', method: RequestMethod.GET },
        // Signing in has no session yet; linking checks its own.
        { path: '/auth/heimdall/app', method: RequestMethod.POST },
        // Heimdall's server calls it: no cookie, a signed logout_token instead.
        {
          path: '/auth/heimdall/backchannel-logout',
          method: RequestMethod.POST,
        },
        { path: '/auth/signup', method: RequestMethod.ALL },
        { path: '/users/username-available', method: RequestMethod.GET },
        { path: '/avatars/*file', method: RequestMethod.GET },
      )
      .forRoutes('');
  }
}
