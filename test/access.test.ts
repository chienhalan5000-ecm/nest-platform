import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Service } from '@chienhalan5000-ecm/nest-platform/testing';
import type { TestDatabase } from '@chienhalan5000-ecm/nest-platform/testing/database';
import { createDatabase, startSample } from './sample.ts';

let database: TestDatabase;
let service: Service;
before(async () => {
  database = await createDatabase();
  service = await startSample(database.url('app'));
});
after(async () => {
  await service.stop();
  await database.drop();
});

const shop = crypto.randomUUID();

test('a route that does not say who may call it answers 401', async () => {
  const response = await fetch(`${service.url}/access/unmarked/7`);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('content-type'), 'application/problem+json');
  assert.doesNotMatch(await response.text(), /reached/);
});

test('a route with a schema for its path parameter works and checks it, also when the controller inherits it', async () => {
  const response = await fetch(`${service.url}/access/checked/${shop}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: shop });
  assert.equal((await fetch(`${service.url}/access/checked/7`)).status, 422);
});

test('one schema for all path parameters works and checks them', async () => {
  const response = await fetch(`${service.url}/access/checked/${shop}/${shop}`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { shop, id: shop });
  assert.equal((await fetch(`${service.url}/access/checked/7/${shop}`)).status, 422);
});

for (const [what, method, path, handler] of [
  ['a body', 'POST', 'body', 'body'],
  ['one field of a body', 'POST', 'field', 'field'],
  ['a raw body', 'POST', 'raw', 'raw'],
  ['one of two path parameters', 'GET', `path/${shop}/7`, 'path'],
  ['a path parameter only through the request', 'GET', 'request/7', 'request'],
  ['a path parameter that it does not declare', 'GET', `forgotten/7/${shop}`, 'forgotten'],
  ['a path parameter that the schema for all of them does not name', 'GET', `unnamed/7/${shop}`, 'unnamed'],
  ['path parameters with a schema that names none of them', 'GET', 'record/7', 'record'],
  ['a body, below a decorator that replaces the method,', 'POST', 'wrapped', 'wrapped'],
] as const) {
  test(`a route that takes ${what} without a schema is refused, and the log names it`, async () => {
    const response = await fetch(`${service.url}/access/unchecked/${path}`, { method });
    assert.equal(response.status, 500);
    const { trace_id } = (await response.json()) as { trace_id: string };
    const line = service.logs.find((log) => log.level === 'ERROR' && log.trace_id === trace_id);
    assert.match(JSON.stringify(line), new RegExp(`AccessController\\.${handler}: .*schema`));
  });
}

test('a 401 and a 403 leave one log line each, without the address, the token or the body', async () => {
  const refusing = await startSample(database.url('app'));
  const headers = { authorization: 'Bearer s3cret-token', cookie: 'session=s3cret-cookie' };
  const refused: Record<number, string> = {};
  for (const path of ['unmarked', 'forbidden']) {
    const query = path === 'unmarked' ? '?token=s3cret-query' : '';
    const response = await fetch(`${refusing.url}/access/${path}/s3cret-id${query}`, { headers });
    refused[response.status] = ((await response.json()) as { trace_id: string }).trace_id;
  }
  assert.deepEqual(Object.keys(refused), ['401', '403']);
  await refusing.stop(); // the output is complete

  for (const [status, route] of [
    [401, '/access/unmarked/:id'],
    [403, '/access/forbidden/:id'],
  ] as const) {
    const lines = refusing.logs.filter(({ trace_id }) => trace_id === refused[status]);
    assert.equal(lines.length, 1);
    const { time: _time, span_id: _span, ...line } = lines[0]!;
    assert.deepEqual(line, {
      level: 'WARN',
      msg: 'Request refused',
      status,
      route,
      context: 'ProblemFilter',
      trace_id: refused[status],
    });
  }
  assert.doesNotMatch(refusing.output.join(), /s3cret/);
});
