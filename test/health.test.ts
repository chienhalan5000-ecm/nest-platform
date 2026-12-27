import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestDatabase } from '@chienhalan5000-ecm/nest-platform/testing/database';
import { createDatabase, startSample } from './sample.ts';

let database: TestDatabase;
before(async () => {
  database = await createDatabase();
});
after(() => database.drop());

test('is healthy and ready with its database', async () => {
  const service = await startSample(database.url('app'));
  for (const path of ['/healthz', '/readyz']) {
    const response = await fetch(service.url + path);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  }
  await service.stop();
});

// Port 9 refuses at once. 192.0.2.1 is reserved for documentation: nothing ever answers, so only a timeout helps.
for (const host of ['127.0.0.1:9', '192.0.2.1']) {
  test(`is healthy but not ready while the database at ${host} does not answer`, async () => {
    const service = await startSample(`postgres://sample_app:x@${host}/sample_db`);
    assert.equal((await fetch(`${service.url}/healthz`)).status, 200);
    const start = performance.now();
    const response = await fetch(`${service.url}/readyz`);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('content-type'), 'application/problem+json');
    assert.ok(performance.now() - start < 2000);
    await service.stop();
  });
}

test('survives losing its database connections', async () => {
  const service = await startSample(database.url('app'));
  assert.equal((await fetch(`${service.url}/readyz`)).status, 200);
  await database.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await fetch(`${service.url}/readyz`)).status, 200);
  await service.stop();
});
