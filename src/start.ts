import { tracing } from './tracing.js'; // stays first, see tracing.ts
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { type DynamicModule, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';
import { diag, DiagLogLevel } from '@opentelemetry/api';
import { PlatformModule } from './http.js';
import { JsonLogger } from './logger.js';

const logger = new JsonLogger();
const ignore = () => {};

/** Every service gets the platform, so none can forget it. */
@Module({})
class Root {}

/** Checks the settings, serves HTTP, and stops in order on SIGTERM. The whole `main.ts` of a service, see README.md. */
export async function start<Config extends { PORT: number }>(
  app: { forRoot(config: Config): DynamicModule },
  loadConfig: (env: NodeJS.ProcessEnv) => Config,
): Promise<void> {
  let config: Config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    logger.error((error as Error).message);
    process.exit(1);
  }

  diag.setLogger(
    {
      error: (message) => logger.warn(`OpenTelemetry: ${message}`),
      warn: ignore,
      info: ignore,
      debug: ignore,
      verbose: ignore,
    },
    DiagLogLevel.ERROR,
  );

  const nest = await NestFactory.create<NestNodeApplication>(
    { module: Root, imports: [PlatformModule, app.forRoot(config)] },
    new NodeAdapter(),
    {
      logger,
      bodyParser: false,
    },
  );
  // Nest would also accept a form and ignore a body of any other type. Here every body is read as JSON or gets a 400.
  nest.useBodyParser('json', { type: () => true, strict: false });

  process.once('SIGTERM', () => void stop(nest));
  process.once('SIGINT', () => void stop(nest));

  const server = await nest.listen(config.PORT);
  logger.log(`Listening on port ${(server.address() as AddressInfo).port}`);
}

// The longest parts of a stop follow each other: a Kafka consumer gets 6 s at most, then sending the last traces takes up to 2 s.
async function stop(nest: NestNodeApplication): Promise<void> {
  logger.log('Stopping');
  setTimeout(() => {
    logger.error('A request did not end in time');
    process.exit(1);
  }, 8000).unref();
  await nest.close(); // no new connections, waits for running requests, then closes the database
  // The time limit of the exporter starts when the collector has taken the connection, so it does not end a stop by itself.
  const sent = tracing.shutdown().then(
    () => true,
    () => false,
  );
  if (!(await Promise.race([sent, sleep(2000, false)]))) logger.warn('Not all of the last traces were sent');
  process.exit(0);
}
