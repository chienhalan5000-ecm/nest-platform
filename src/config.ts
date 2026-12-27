import { readFileSync } from 'node:fs';
import { z } from 'zod';

/** A secret comes as the path of a file. Messages name the setting and never quote the content. */
export const secretFile = z.string().transform((path, context) => {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    context.addIssue('the file cannot be read');
    return z.NEVER;
  }
});

export const postgresUrlFile = secretFile.pipe(
  z.url({ protocol: /^postgres(ql)?$/, error: 'the file holds no postgres:// URL' }),
);

/** The settings of every service. Spread them into the `z.object` of its own `config.ts`. */
export const platformSettings = {
  APP_ENV: z.enum(['dev', 'production']),
  PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  // Read by the OpenTelemetry SDK in tracing.ts, checked here.
  OTEL_SERVICE_NAME: z.string().min(1),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url({ protocol: /^https?$/ }),
};

export function readConfig<Schema extends z.ZodType>(schema: Schema, env: NodeJS.ProcessEnv): z.output<Schema> {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  throw new Error(
    'Wrong settings: ' + result.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`).join('; '),
  );
}
