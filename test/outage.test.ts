import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { Database as PlatformDatabase } from '@chienhalan5000-ecm/nest-platform/database';
import { Proxy, type TestDatabase } from '@chienhalan5000-ecm/nest-platform/testing/database';
import { createDatabase, startSample } from './sample.ts';

class Database extends PlatformDatabase<{ ping: { id: string; version: number } }> {}

let database: TestDatabase;
let proxy: Proxy;
before(async () => {
  database = await createDatabase();
  proxy = await Proxy.start();
});
afterEach(() => proxy.thaw());
after(async () => {
  proxy.stop();
  await database.drop();
});

/** What another session sees. */
async function stored(id: string): Promise<{ version: number; events: number }> {
  const { rows } = await database.admin.query<{ version: number; events: number }>(
    `SELECT coalesce((SELECT version FROM ping WHERE id = $1), 0)::int AS version,
            (SELECT count(*) FROM ping_event WHERE ping_id = $1)::int AS events`,
    [id],
  );
  return rows[0]!;
}

async function unavailable(response: Response): Promise<void> {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('content-type'), 'application/problem+json');
  const { detail } = (await response.json()) as { detail: string };
  assert.match(detail, /^The database does not answer/);
}

test('a write reported as done is stored, also after BEGIN was sent to a frozen database', async () => {
  const client = new Database(proxy.url(database.url('app')));
  const id = crypto.randomUUID();
  await client.selectFrom('ping').selectAll().execute(); // leaves an idle connection in the pool
  proxy.freeze();
  await assert.rejects(client.transaction().execute(() => assert.fail('BEGIN had no answer')));

  const write = client.insertInto('ping').values({ id, version: 1 }).returning('id').execute();
  proxy.thaw();
  assert.deepEqual(await write, [{ id }]);
  assert.equal((await stored(id)).version, 1);
  await client.destroy();
});

test('answers 503 while the database is frozen, and works again without a restart', async () => {
  const service = await startSample(proxy.url(database.url('app')));
  const id = crypto.randomUUID();
  await service.post('/pings', { id });
  proxy.freeze();
  // One ping uses the open connection, the others wait for a new one.
  for (const response of await Promise.all([1, 2, 3].map(() => service.post('/pings', { id })))) {
    await unavailable(response);
  }
  proxy.thaw();
  assert.equal((await service.post('/pings', { id })).status, 202);
  const { version, events } = await stored(id);
  assert.equal(version, events);
  await service.stop();
});

test('answers 503 when COMMIT gets no answer, stores all or nothing, and the caller can repeat', async () => {
  const service = await startSample(proxy.url(database.url('app')));
  const id = crypto.randomUUID();
  proxy.freezeAt('commit');
  const start = performance.now();
  await unavailable(await service.post('/pings', { id }));
  assert.ok(performance.now() - start < 7000); // one timeout, not a second one for ROLLBACK
  proxy.thaw();

  const again = await service.post('/pings', { id });
  assert.equal(again.status, 202);
  const { version } = (await again.json()) as { version: number };
  assert.deepEqual(await stored(id), { version, events: version });
  await service.stop();
});

test('answers 503 and keeps running when the database ends the connection of a running request', async () => {
  const service = await startSample(database.url('app'));
  const id = crypto.randomUUID();
  await service.post('/pings', { id });
  await database.admin.query('BEGIN');
  await database.admin.query('SELECT FROM ping WHERE id = $1 FOR UPDATE', [id]); // makes the next ping wait
  const running = service.post('/pings', { id });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await database.disconnect();
  await database.admin.query('COMMIT');
  await unavailable(await running);
  await service.stop();
});

for (const host of ['127.0.0.1:9', '192.0.2.1']) {
  test(`answers 503 when the database at ${host} cannot be reached`, async () => {
    const service = await startSample(`postgres://sample_app:not-a-secret@${host}/sample_db`);
    await unavailable(await service.post('/pings', { id: crypto.randomUUID() }));
    await service.stop();
  });
}
