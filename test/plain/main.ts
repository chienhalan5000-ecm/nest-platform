import { start } from '@chienhalan5000-ecm/nest-platform/start'; // stays first
import { platformSettings, readConfig } from '@chienhalan5000-ecm/nest-platform/config';
import { Module } from '@nestjs/common';
import { z } from 'zod';

/** A service without a database, as `bff` will be. */
@Module({})
class AppModule {
  static forRoot() {
    return { module: AppModule };
  }
}

await start(AppModule, (env) => readConfig(z.object(platformSettings), env));
