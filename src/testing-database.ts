// A real PostgreSQL for the tests of a service, set up like the databases of the platform.
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, connect as connectTo, createServer } from 'node:net';
import { Client } from 'pg';
import { serviceName } from './testing.js';

type Role = 'migrate' | 'app' | 'relay';

const superuser = process.env['TEST_DATABASE_URL'];
if (!superuser) throw new Error('TEST_DATABASE_URL is missing: a superuser of a throwaway PostgreSQL, see README.md');
const PASSWORD = 'not-a-secret-only-for-tests';

/** The part of infra/compose/tools/provision.py that the migrations depend on. The superuser runs it in a new database. */
const PROVISION = `
DO $$
BEGIN
    EXECUTE format('ALTER DATABASE %I OWNER TO ${serviceName}_migrate', current_database());
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${serviceName}_app, ${serviceName}_relay', current_database());
END
$$;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ${serviceName}_app, ${serviceName}_relay;
ALTER DEFAULT PRIVILEGES FOR ROLE ${serviceName}_migrate IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${serviceName}_app;
ALTER DEFAULT PRIVILEGES FOR ROLE ${serviceName}_migrate IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${serviceName}_app;
ALTER DEFAULT PRIVILEGES FOR ROLE ${serviceName}_migrate REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
`;

export async function connect(url: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  client.on('error', () => {}); // dropping the database at the end closes it
  await client.connect();
  return client;
}

async function createRoles(root: Client): Promise<void> {
  await root.query('SELECT pg_advisory_lock(1)'); // test files run at the same time and roles are shared
  for (const role of [`${serviceName}_migrate`, `${serviceName}_app`, `${serviceName}_relay`]) {
    const { rowCount } = await root.query('SELECT FROM pg_roles WHERE rolname = $1', [role]);
    // nosemgrep: ecm-ts-injection -- DDL takes no parameters; serviceName is checked in testing.ts
    if (!rowCount) await root.query(`CREATE ROLE ${role} LOGIN`);
    // nosemgrep: ecm-ts-injection -- DDL takes no parameters; serviceName is checked in testing.ts, PASSWORD is a constant
    await root.query(`ALTER ROLE ${role} PASSWORD '${PASSWORD}'`);
  }
  // nosemgrep: ecm-ts-injection -- DDL takes no parameters; serviceName is checked in testing.ts
  await root.query(`ALTER ROLE ${serviceName}_app SET statement_timeout = '5s'`);
  await root.query('SELECT pg_advisory_unlock(1)');
}

export class TestDatabase {
  readonly name = `test_${crypto.randomUUID().replaceAll('-', '')}`;
  admin!: Client;

  static async create({ migrated = true } = {}): Promise<TestDatabase> {
    const database = new TestDatabase();
    const root = await connect(superuser!);
    await createRoles(root);
    // nosemgrep: ecm-ts-injection -- DDL takes no parameters; the name comes from randomUUID()
    await root.query(`CREATE DATABASE ${database.name}`);
    await root.end();
    database.admin = await connect(database.url());
    await database.admin.query(PROVISION);
    if (migrated) database.dbmate('migrate', '--strict');
    return database;
  }

  url(role?: Role): string {
    const url = new URL(superuser!);
    url.pathname = this.name;
    url.searchParams.set('sslmode', 'disable');
    if (role) {
      url.username = `${serviceName}_${role}`;
      url.password = PASSWORD;
    }
    return url.href;
  }

  /** Ends every connection of the service, as a restart of PostgreSQL does. */
  async disconnect(): Promise<void> {
    await this.admin.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = $1 AND datname = $2',
      [`${serviceName}_app`, this.name],
    );
  }

  dbmate(...command: string[]): void {
    execFileSync('node_modules/.bin/dbmate', ['--no-dump-schema', '--migration-lock', ...command], {
      env: { ...process.env, DATABASE_URL: this.url('migrate') },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }

  async drop(): Promise<void> {
    await this.admin.end();
    const root = await connect(superuser!);
    // nosemgrep: ecm-ts-injection -- DDL takes no parameters; the name comes from randomUUID()
    await root.query(`DROP DATABASE ${this.name} WITH (FORCE)`);
    await root.end();
  }
}

/**
 * Stands between the service and PostgreSQL and behaves like a paused server: connections stay open and accept what is
 * sent, and nothing answers. `thaw()` delivers everything in the order it was sent, as the kernel does for PostgreSQL.
 */
export class Proxy {
  #held: (() => void)[] | null = null;
  #trigger: string | null = null;
  readonly #target = new URL(superuser!);
  readonly #server = createServer((client) => {
    const server = connectTo(Number(this.#target.port || 5432), this.#target.hostname);
    client.on('data', (data) => {
      if (this.#trigger && data.includes(this.#trigger)) this.freeze();
      this.#pass(() => server.write(data));
    });
    server.on('data', (data) => this.#pass(() => client.write(data)));
    client.on('close', () => this.#pass(() => server.end()));
    server.on('close', () => this.#pass(() => client.destroy()));
    for (const socket of [client, server]) socket.on('error', () => {}); // 'close' follows
  });

  static async start(): Promise<Proxy> {
    const proxy = new Proxy();
    proxy.#server.listen(0, '127.0.0.1');
    await once(proxy.#server, 'listening');
    return proxy;
  }

  #pass(action: () => void): void {
    if (this.#held) this.#held.push(action);
    else action();
  }

  /** The same database, reached through this proxy. */
  url(url: string): string {
    const through = new URL(url);
    through.host = `127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    return through.href;
  }

  freeze(): void {
    this.#held ??= [];
  }

  /** Freezes as soon as the service sends this text; the text itself is held back too. */
  freezeAt(text: string): void {
    this.#trigger = text;
  }

  thaw(): void {
    const held = this.#held ?? [];
    this.#held = null;
    this.#trigger = null;
    for (const action of held) action();
  }

  stop(): void {
    this.thaw();
    this.#server.close();
  }
}
