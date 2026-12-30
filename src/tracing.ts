// Loads before the application code of a service, because `pg` is patched only when it loads after this file has run.
// `start` imports it first.
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { defaultResource, detectResources, envDetector } from '@opentelemetry/resources';
import { BatchSpanProcessor, type ReadableSpan, TracerProvider } from '@opentelemetry/sdk-trace';
import type { NodeRequest } from '@nestjs/platform-node';

// The instrumentations always record these. They can hold personal data, so they must not leave the process.
const PRIVATE = ['client.address', 'network.peer.address', 'url.full', 'url.path', 'url.query', 'user_agent.original'];

class PrivateBatchSpanProcessor extends BatchSpanProcessor {
  override onEnd(span: ReadableSpan): void {
    for (const key of PRIVATE) delete span.attributes[key];
    // The text of an error, in which PostgreSQL quotes values. Its type stays, and so does an event that holds a text only: that
    // text was written for the trace, such as the one with the SQLSTATE from the instrumentation of pg.
    delete span.status.message;
    for (const { attributes } of span.events) {
      if (!attributes?.['exception.type']) continue;
      delete attributes['exception.message'];
      delete attributes['exception.stacktrace'];
    }
    super.onEnd(span);
  }
}

const require = createRequire(import.meta.url);
// `import` puts a module into the cache before it runs, so only `loaded` tells that it ran.
if (Object.values(require.cache).some((module) => module?.loaded && module.filename.includes('/node_modules/pg/'))) {
  throw new Error('pg was loaded before the tracing: import nest-platform/start first in main.ts');
}

context.setGlobalContextManager(new AsyncLocalStorageContextManager());
propagation.setGlobalPropagator(new W3CTraceContextPropagator());

/** `shutdown()` sends the spans that are still in memory. */
export const tracing = new TracerProvider({
  resource: defaultResource().merge(detectResources({ detectors: [envDetector] })), // OTEL_SERVICE_NAME
  spanProcessors: [
    // Reads OTEL_EXPORTER_OTLP_ENDPOINT. The timeout includes retries, and shutdown waits for it.
    new PrivateBatchSpanProcessor({ exporter: new OTLPTraceExporter({ timeoutMillis: 2000 }) }),
  ],
});
trace.setGlobalTracerProvider(tracing);

registerInstrumentations({
  instrumentations: [
    new HttpInstrumentation({
      ignoreIncomingRequestHook: ({ url }) => url === '/healthz' || url === '/readyz',
      // No instrumentation knows the Nest router, so the route template comes from the request.
      applyCustomAttributesOnSpan(span, request) {
        const { method, route } = request as NodeRequest;
        if (!route) return;
        span.setAttribute('http.route', route.path);
        span.updateName(`${method} ${route.path}`);
      },
    }),
    new PgInstrumentation({ requireParentSpan: true }),
  ],
});

// Instrumentations see `require`, not `import`, of a built-in module. Loading them once here patches both, so the
// deprecated `--experimental-loader` of OpenTelemetry is not needed (it costs 60 MB, see RESULTS.md in pricing).
// shortcut: a client library that is published only as ES module would still need that loader.
require('node:http');
require('node:https');
syncBuiltinESMExports();
