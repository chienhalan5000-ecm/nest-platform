// Starts the sample service in test/sample with the helpers that the services use.
import { connect, secretFile, Service, TestDatabase } from '@chienhalan5000-ecm/nest-platform/testing';

const MAIN = 'build/sample/main.js';

export const startSample = (url: string, env: Record<string, string> = {}): Promise<Service> =>
  Service.start({ DATABASE_URL_FILE: secretFile(url), ...env }, MAIN);

export const refuseSample = (env: Record<string, string>) => Service.refuse(env, MAIN);

export async function createDatabase(): Promise<TestDatabase> {
  const database = await TestDatabase.create({ migrated: false });
  const owner = await connect(database.url('migrate'));
  await owner.query(`CREATE TABLE ping (id uuid PRIMARY KEY, version bigint NOT NULL);
                     CREATE TABLE ping_event (ping_id uuid NOT NULL, version bigint NOT NULL)`);
  await owner.end();
  return database;
}
