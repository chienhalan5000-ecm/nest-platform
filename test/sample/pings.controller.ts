import { Public } from '@chienhalan5000-ecm/nest-platform/http';
import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Database } from './database.js';

const pingSchema = z.strictObject({ id: z.uuid() });

@Controller('pings')
export class PingsController {
  constructor(private readonly database: Database) {}

  /** Two writes in one transaction, so that a test can see a half of it. */
  @Public()
  @Post()
  @HttpCode(202)
  ping(@Body({ schema: pingSchema }) { id }: z.infer<typeof pingSchema>) {
    return this.database.transaction().execute(async (transaction) => {
      const ping = await transaction
        .insertInto('ping')
        .values({ id, version: 1 })
        .onConflict((conflict) =>
          conflict.column('id').doUpdateSet((row) => ({ version: row('ping.version', '+', 1) })),
        )
        .returning(['id', 'version'])
        .executeTakeFirstOrThrow();
      await transaction.insertInto('ping_event').values({ ping_id: ping.id, version: ping.version }).execute();
      return ping;
    });
  }
}
