import { Database as PlatformDatabase } from '@chienhalan5000-ecm/nest-platform/database';

type DB = { ping: { id: string; version: number }; ping_event: { ping_id: string; version: number } };

export class Database extends PlatformDatabase<DB> {}
