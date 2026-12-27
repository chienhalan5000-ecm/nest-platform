import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { Collector, Service } from '@chienhalan5000-ecm/nest-platform/testing';

const directory = mkdtempSync(join(tmpdir(), 'package-test-'));
after(() => rmSync(directory, { recursive: true }));

test('a service without a database installs the package without pg, starts and stops', async () => {
  const npm = (...args: string[]) => execFileSync('npm', args, { cwd: directory, encoding: 'utf8' });
  const [packed] = JSON.parse(npm('pack', resolve(), '--json')) as [{ filename: string }];
  const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    devDependencies: Record<string, string>;
  };
  const needed = ['@nestjs/common', '@nestjs/core', '@nestjs/platform-node', '@opentelemetry/api'];
  const dependencies = Object.fromEntries(
    [...needed, 'reflect-metadata', 'rxjs', 'zod'].map((name) => [name, devDependencies[name]]),
  );
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: 'plain', type: 'module', dependencies }));
  copyFileSync('build/plain/main.js', join(directory, 'main.js'));
  npm('install', '--prefer-offline', '--ignore-scripts', '--no-audit', '--no-fund', `./${packed.filename}`);
  for (const name of ['pg', 'kysely']) assert.ok(!existsSync(join(directory, 'node_modules', name)), name);
  const { TEST_DATABASE_URL: _, ...env } = process.env;
  const load = `await import('@chienhalan5000-ecm/nest-platform/testing')`;
  execFileSync(process.execPath, ['--input-type=module', '-e', load], { cwd: directory, env }); // for its tests

  const collector = await Collector.start();
  const service = await Service.start({ OTEL_EXPORTER_OTLP_ENDPOINT: collector.url }, join(directory, 'main.js'));
  for (const path of ['/healthz', '/readyz']) assert.equal((await fetch(service.url + path)).status, 200);
  assert.equal((await fetch(`${service.url}/nothing`)).status, 404);
  assert.equal(await service.stop(), 0);
  assert.equal(collector.spans.length, 1);
  collector.stop();
});

// GitHub Packages leaves `peerDependenciesMeta` out of what it tells npm, so an optional peer is installed like any other.
test('no optional peer dependency, because GitHub Packages makes it a required one', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as Record<string, object | undefined>;
  assert.equal(manifest['peerDependenciesMeta'], undefined);
  for (const name of ['pg', 'kysely']) assert.ok(!(name in manifest['peerDependencies']!), name);
});

test('refuses to start when pg was loaded before the tracing', () => {
  const load = `await import('pg'); await import('@chienhalan5000-ecm/nest-platform/tracing')`;
  assert.throws(
    () => execFileSync(process.execPath, ['--input-type=module', '-e', load], { stdio: 'pipe' }),
    /pg was loaded before the tracing/,
  );
});

test('the log keeps the values of a row out of an error of PostgreSQL', async () => {
  const { DatabaseError } = await import('pg');
  const { JsonLogger } = await import('@chienhalan5000-ecm/nest-platform/logger');
  const error = Object.assign(new DatabaseError('Key (phone)=(0912345678) already exists', 1, 'error'), {
    code: '23505',
    severity: 'ERROR',
    detail: 'Key (phone)=(0912345678)',
  });
  const lines: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (text) => lines.push(String(text)) > 0;
  try {
    new JsonLogger().error('Failed', new Error('outer', { cause: error }));
  } finally {
    process.stdout.write = write;
  }
  assert.match(lines.join(), /23505/);
  assert.doesNotMatch(lines.join(), /0912345678/);
});
