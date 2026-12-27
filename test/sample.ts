// Starts the sample service in test/sample with the helpers that the services use.
import { secretFile, Service } from '@chienhalan5000-ecm/nest-platform/testing';
import { TestDatabase } from '@chienhalan5000-ecm/nest-platform/testing/database';

const MAIN = 'build/sample/main.js';

export const startSample = (url: string, env: Record<string, string> = {}): Promise<Service> =>
  Service.start({ DATABASE_URL_FILE: secretFile(url), ...env }, MAIN);

export const refuseSample = (env: Record<string, string>) => Service.refuse(env, MAIN);

/** With the tables from db/migrations. */
export const createDatabase = () => TestDatabase.create();
