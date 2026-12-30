import { Controller, Get, Inject, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Public } from './access.guard.js';

/** Rejects while the service cannot work. `DatabaseModule` provides it; a service without one is ready once it runs. */
export const READINESS = Symbol('readiness');
export type Readiness = () => Promise<unknown>;

@Controller()
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(@Optional() @Inject(READINESS) private readonly readiness?: Readiness) {}

  @Public()
  @Get('healthz')
  alive() {
    return { status: 'ok' };
  }

  @Public()
  @Get('readyz')
  async ready() {
    try {
      await this.readiness?.();
    } catch (error) {
      this.logger.warn('Not ready', error);
      throw new ServiceUnavailableException('The database does not answer');
    }
    return { status: 'ok' };
  }
}
