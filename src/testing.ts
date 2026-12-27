// Tests run the built service as its own process, the way production does. The working directory is the repo of the service:
// `npm test` starts there. What needs PostgreSQL is in testing-database.ts, so that a service without a database needs no `pg`.
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { type AddressInfo, connect as connectTo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';

const { name } = JSON.parse(readFileSync('package.json', 'utf8')) as { name: string };
/** Also the first part of its database roles. */
export const serviceName = name.replace(/^@.*\//, '').replaceAll('-', '_');
if (!/^[a-z_]+$/.test(serviceName))
  throw new Error('package.json: the name of the service must be letters and hyphens');
const directory = mkdtempSync(join(tmpdir(), `${serviceName}-test-`));

export function secretFile(content: string): string {
  const path = join(directory, crypto.randomUUID());
  writeFileSync(path, content);
  return path;
}

export type LogLine = { time: string; level: string; msg: string; trace_id?: string; span_id?: string };

export class Service {
  readonly output: string[] = [];
  readonly child: ChildProcess;
  readonly exited: Promise<number | null>;
  url = '';

  constructor(env: Record<string, string>, main: string) {
    this.child = spawn(process.execPath, [main], {
      env: {
        APP_ENV: 'dev',
        PORT: '0',
        OTEL_SERVICE_NAME: serviceName,
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9', // nothing listens there: tests run without a collector
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    process.on('exit', () => this.child.kill('SIGKILL')); // a failed test must not leave it running
    this.exited = once(this.child, 'close').then(([code]) => code as number | null);
    createInterface(this.child.stderr!).on('line', (line) => this.output.push(line));
  }

  /** Starts the service and waits until it listens. */
  static async start(env: Record<string, string>, main = 'dist/main.js'): Promise<Service> {
    const service = new Service(env, main);
    const listening = new Promise<string>((resolve) => {
      createInterface(service.child.stdout!).on('line', (line) => {
        service.output.push(line);
        const port = /Listening on port (\d+)/.exec(line)?.[1];
        if (port) resolve(port);
      });
    });
    const port = await Promise.race([listening, service.exited.then(() => null)]);
    if (!port) throw new Error(`The service stopped:\n${service.output.join('\n')}`);
    service.url = `http://127.0.0.1:${port}`;
    return service;
  }

  /** Starts the service with settings it must refuse. */
  static async refuse(
    env: Record<string, string>,
    main = 'dist/main.js',
  ): Promise<{ code: number | null; output: string }> {
    const service = new Service(env, main);
    createInterface(service.child.stdout!).on('line', (line) => service.output.push(line));
    const timer = setTimeout(() => service.child.kill('SIGKILL'), 5000);
    const code = await service.exited;
    clearTimeout(timer);
    return { code, output: service.output.join('\n') };
  }

  get logs(): LogLine[] {
    return this.output.map((line) => JSON.parse(line) as LogLine);
  }

  async stop(): Promise<number | null> {
    this.child.kill('SIGTERM');
    return this.exited;
  }

  post(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(this.url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }
}

type Attribute = { key: string; value: { stringValue?: string; intValue?: number } };
type OtlpSpan = { traceId: string; spanId: string; parentSpanId?: string; name: string; kind: number };
export type Span = OtlpSpan & { attributes: Record<string, unknown>; scope: string };
type OtlpBody = {
  resourceSpans: { scopeSpans: { scope: { name: string }; spans: (OtlpSpan & { attributes: Attribute[] })[] }[] }[];
};

/** Receives spans the way the OpenTelemetry Collector does. */
export class Collector {
  readonly spans: Span[] = [];
  answersAfter = 0; // ms
  readonly server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      for (const { scopeSpans } of (JSON.parse(body) as OtlpBody).resourceSpans) {
        for (const { scope, spans } of scopeSpans) {
          for (const { attributes, ...span } of spans) {
            const values = attributes.map(({ key, value }) => [key, value.stringValue ?? Number(value.intValue)]);
            this.spans.push({ ...span, scope: scope.name, attributes: Object.fromEntries(values) });
          }
        }
      }
      response.setHeader('content-type', 'application/json');
      setTimeout(() => response.end('{}'), this.answersAfter);
    });
  });

  static async start(): Promise<Collector> {
    const collector = new Collector();
    collector.server.listen(0, '127.0.0.1');
    await once(collector.server, 'listening');
    return collector;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}

/**
 * A collector whose process hangs: it never answers. The kernel still takes connections for it (`taken`) until its queue
 * is full, and then ignores new ones (`ignored`), the same as a network that drops every packet.
 */
export class HungCollector {
  readonly #sockets: Socket[] = [];
  #worker!: Worker;
  url = '';

  static async start(connections: 'taken' | 'ignored'): Promise<HungCollector> {
    const collector = new HungCollector();
    collector.#worker = new Worker(
      `const { parentPort, workerData } = require('node:worker_threads');
       const server = require('node:net').createServer();
       server.listen({ port: 0, host: '127.0.0.1', backlog: workerData }, () => {
         parentPort.postMessage(server.address().port);
         Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
       });`,
      { eval: true, workerData: connections === 'ignored' ? 1 : 511 },
    );
    const [port] = (await once(collector.#worker, 'message')) as [number];
    collector.url = `http://127.0.0.1:${port}`;
    if (connections === 'ignored') {
      for (let i = 0; i < 4; i++) collector.#sockets.push(connectTo(port, '127.0.0.1').on('error', () => {}));
      await once(collector.#sockets[0]!, 'connect');
    }
    return collector;
  }

  async stop(): Promise<void> {
    for (const socket of this.#sockets) socket.destroy();
    await this.#worker.terminate();
  }
}
