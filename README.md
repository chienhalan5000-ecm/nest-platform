# nest-platform

The technical code that every ECM service on NestJS shares: `@chienhalan5000-ecm/nest-platform`, private on GitHub Packages.
Why a package and why there: ADR 0023. Business code stays in the services.

| Import                | What it gives                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `/start`              | `start(AppModule, loadConfig)`: the whole `main.ts`. Tracing first, settings, HTTP, an ordered stop within 10 s                       |
| `/config`             | `platformSettings`, `secretFile`, `postgresUrlFile`, `readConfig`                                                                     |
| `/database`           | `Database` (Kysely, a lost connection becomes a 503) and `DatabaseModule`. The only one a running service needs `pg` and `kysely` for |
| `/http`               | `PlatformModule`: closed routes, problem+json, input schemas, unknown query parameters, health checks. `start` adds it. `Public`      |
| `/logger`, `/tracing` | JSON log lines with the trace id; OpenTelemetry. `start` uses both                                                                    |
| `/testing`            | `Service`, `Collector`, `HungCollector`, `secretFile`: the built service as a process                                                 |
| `/testing/database`   | `TestDatabase`, `Proxy`: a real PostgreSQL with the migrations of the service. Needs `pg` and `dbmate` in the service                 |

## Use it in a service

`.npmrc`, two lines:

    @chienhalan5000-ecm:registry=https://npm.pkg.github.com
    //npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}

`src/main.ts`. The import of `start` stays first: it patches `http` and `pg` before anything else loads them, and stops the
process when `pg` was there before.

    import { start } from '@chienhalan5000-ecm/nest-platform/start'; // stays first
    import { AppModule } from './app.module.js';
    import { loadConfig } from './config.js';

    await start(AppModule, loadConfig);

A complete service is in [test/sample](test/sample), one without a database in [test/plain](test/plain). A service without a
database leaves `pg` and `kysely` out of its `package.json`. One with a database lists both, in the versions of the `devDependencies`
here: npm does not compare them. They are no `peerDependencies`, because GitHub Packages does not tell npm that a peer is optional, so
every service would get them.

The test helpers take the name of the service from its `package.json`: `pricing` gets the database roles `pricing_migrate`,
`pricing_app` and `pricing_relay`. `npm test` has to start in the root of the repo. `/testing/database` also needs
`TEST_DATABASE_URL`, a superuser of a throwaway PostgreSQL; a service without a database does not import it.

A route is closed until it says who may call it: without `@Public()` from `/http` it answers 401. The mark goes on a method, never
on a whole class. Every body and every path parameter needs a `schema`: a route without one answers 500, and the log names it. One
schema for all path parameters is a plain `z.object` that names each of them, without `.transform()`, `.readonly()` or `.and()`;
the log calls any other one missing. Not checked: `@Query`, `@Headers` and cookies without a `schema`, and a body that comes from
`@Req()` or a decorator of your own. A 401 or 403 leaves one log line, `Request refused`, with the status and the template of the
route.

A new repo also needs, once:

1. Read access to the package, on the web only: the settings of the package, "Manage Actions access", add the repo, role Read.
2. In its workflows `packages: read` and `npm_token: ${{ secrets.GITHUB_TOKEN }}`, see the README of the repo `ci`.
3. In its Dockerfile, so that the token is in no layer:

       RUN --mount=type=secret,id=npm_token,required=true NODE_AUTH_TOKEN="$(cat /run/secrets/npm_token)" npm ci

**`E401` or `E403` from `npm ci`.** On the PC: `NODE_AUTH_TOKEN` is not set, or the token in
`/opt/ecm/secrets/github_packages_read` has expired; the owner makes a new classic token with `read:packages` only. In CI: step 1
or 2 is missing. A service that already runs is not affected.

## Test

On the PC, in a copy of this repo that belongs to user 10001. Nothing needs Node.js on the host.

    npmc() { docker compose -f test/compose.yaml run --rm npm "$@"; }
    npmc ci
    npmc run check       # what CI runs: formatter, linter, type check, build, tests; about 35 s
    npmc run format      # fix the formatting
    docker compose -f test/compose.yaml down -v    # when you are done

## Release

1. In a pull request raise `version`: `npmc version 0.1.1 --no-git-tag-version`. While it starts with 0, the second number is for
   a change that a service has to react to, the third for everything else.
2. After the merge tag that commit, `git tag -a v0.1.1 -m "What changed" origin/main && git push origin v0.1.1`. CI runs the
   tests again, compares the tag with `package.json` and publishes.
3. Every service takes it by a pull request of its own that raises the number: `npm install --save-exact
@chienhalan5000-ecm/nest-platform@0.1.1`. Red: that service stays on its old version until it is fixed.

Never move a tag, and a published version cannot be published again: a mistake gets a new number.
