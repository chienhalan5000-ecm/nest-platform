import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { Collector } from '@chienhalan5000-ecm/nest-platform/testing';
import type { TestDatabase } from '@chienhalan5000-ecm/nest-platform/testing/database';
import { createDatabase, startSample } from './sample.ts';

let database: TestDatabase;
let collector: Collector;
before(async () => {
  database = await createDatabase();
  collector = await Collector.start();
});
after(async () => {
  collector.stop();
  await database.drop();
});

test('sends one trace with the request and its queries', async () => {
  const service = await startSample(database.url('app'), { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
  await fetch(`${service.url}/healthz`);
  await fetch(`${service.url}/readyz`);
  const id = crypto.randomUUID();
  await service.post('/pings', { id }, { 'user-agent': 'someone' });
  await service.stop(); // sends the spans that are still in memory

  const request = collector.spans.find(({ scope }) => scope === '@opentelemetry/instrumentation-http');
  assert.ok(request, 'no http span');
  assert.equal(request.name, 'POST /pings');
  assert.equal(request.attributes['http.request.method'], 'POST');
  assert.equal(request.attributes['http.route'], '/pings');
  assert.equal(request.attributes['http.response.status_code'], 202);

  const names = collector.spans.map(({ name }) => name);
  assert.ok(names.filter((name) => name.startsWith('pg.query:INSERT')).length === 2, names.join());
  // Health checks leave no trace, so everything belongs to the one request.
  assert.deepEqual([...new Set(collector.spans.map(({ traceId }) => traceId))], [request.traceId]);

  const everything = JSON.stringify(collector.spans);
  for (const personal of ['someone', '127.0.0.1","client', id]) {
    assert.ok(!everything.includes(personal), `${personal} is in a span`);
  }
  assert.equal(request.attributes['client.address'], undefined);
});

test('keeps a query string out of traces and logs, also when it is refused', async () => {
  const service = await startSample(database.url('app'), { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
  const seen = collector.spans.length;
  assert.equal((await service.post('/pings?phone=0912345678', { id: crypto.randomUUID() })).status, 422);
  assert.equal((await fetch(`${service.url}/nothing?phone=0912345678`)).status, 404);
  await service.stop();
  assert.equal(collector.spans.length - seen, 2);
  assert.doesNotMatch(JSON.stringify(collector.spans) + service.output.join(), /0912345678/);
});

test('keeps the values in an error of PostgreSQL out of traces', async () => {
  await database.admin.query(`
    CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'phone 0912345678 of %', NEW.id; END $$;
    CREATE TRIGGER refuse BEFORE INSERT ON ping FOR EACH ROW EXECUTE FUNCTION refuse()`);
  const service = await startSample(database.url('app'), { OTEL_EXPORTER_OTLP_ENDPOINT: collector.url });
  const seen = collector.spans.length;
  const id = crypto.randomUUID();
  assert.equal((await service.post('/pings', { id })).status, 500);
  await service.stop();
  await database.admin.query('DROP FUNCTION refuse CASCADE');
  const spans = JSON.stringify(collector.spans.slice(seen));
  assert.match(spans, /P0001/); // the SQLSTATE stays, so the failed query is there
  assert.doesNotMatch(spans, new RegExp(`0912345678|${id}`));
});

test('keeps the text of an error that a service records itself out of traces', async () => {
  const record = `const { tracing } = await import('@chienhalan5000-ecm/nest-platform/tracing');
    const { trace } = await import('@opentelemetry/api');
    const span = trace.getTracer('test').startSpan('import');
    span.recordException(new TypeError('phone 0912345678'));
    span.recordException('phone 0912345678');
    span.end();
    await tracing.shutdown();`;
  const env = { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: collector.url };
  const seen = collector.spans.length;
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', record], { env });
  const spans = JSON.stringify(collector.spans.slice(seen));
  assert.match(spans, /TypeError/);
  assert.doesNotMatch(spans, /0912345678/);
});

test('keeps the address of an outgoing request out of traces', async () => {
  const call = `const { tracing } = await import('@chienhalan5000-ecm/nest-platform/tracing');
    const { get } = await import('node:http');
    await new Promise((done) => get('http://127.0.0.1:9/users/0912345678?phone=0912345678').on('error', done));
    await tracing.shutdown();`;
  const env = { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: collector.url };
  const seen = collector.spans.length;
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e', call], { env });
  assert.equal(collector.spans.length - seen, 1);
  assert.doesNotMatch(JSON.stringify(collector.spans), /0912345678/);
});
