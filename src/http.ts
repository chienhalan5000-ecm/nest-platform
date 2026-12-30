import { HttpStatus, Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { AccessGuard } from './access.guard.js';
import { HealthController } from './health.controller.js';
import { ProblemFilter } from './problem.filter.js';
import { QueryGuard } from './query.guard.js';

export { Public } from './access.guard.js';

/**
 * For every route of the service: a 401 without `@Public()`, errors as problem+json, a 422 for input that breaks its schema
 * and for unknown query parameters. Adds `/healthz` and `/readyz`.
 */
@Module({
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: AccessGuard }, // before the other one: a stranger learns nothing about a route
    { provide: APP_GUARD, useClass: QueryGuard },
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({ errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY }),
    },
  ],
})
export class PlatformModule {}
