import { platformSettings, postgresUrlFile, readConfig } from '@chienhalan5000-ecm/nest-platform/config';
import { z } from 'zod';

const settings = z.object({ ...platformSettings, DATABASE_URL_FILE: postgresUrlFile });

export type Config = z.infer<typeof settings>;
export const loadConfig = (env: NodeJS.ProcessEnv): Config => readConfig(settings, env);
