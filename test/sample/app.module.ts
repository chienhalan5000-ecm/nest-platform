import { DatabaseModule } from '@chienhalan5000-ecm/nest-platform/database';
import { type DynamicModule, Module } from '@nestjs/common';
import { AccessController } from './access.controller.js';
import type { Config } from './config.js';
import { Database } from './database.js';
import { PingsController } from './pings.controller.js';

/** A service with a database that uses every part of the package. */
@Module({})
export class AppModule {
  static forRoot(config: Config): DynamicModule {
    return {
      module: AppModule,
      imports: [DatabaseModule.forRoot(Database, config.DATABASE_URL_FILE)],
      controllers: [PingsController, AccessController],
    };
  }
}
