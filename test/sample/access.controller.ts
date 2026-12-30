import { Public } from '@chienhalan5000-ecm/nest-platform/http';
import { Body, Controller, ForbiddenException, Get, Param, Post, RawBody, Req } from '@nestjs/common';
import { z } from 'zod';

/** Replaces the method, as a decorator for a cache or a metric does, so the handler no longer has the name of the method. */
const Wrapped = () => (_target: object, _name: string, descriptor: PropertyDescriptor) => {
  const method = descriptor.value as (...args: unknown[]) => unknown;
  descriptor.value = function (this: unknown, ...args: unknown[]) {
    return method.apply(this, args);
  };
};

class Inherited {
  @Public()
  @Get('checked/:id')
  checked(@Param('id', { schema: z.uuid() }) id: string) {
    return { id };
  }
}

const both = z.object({ shop: z.uuid(), id: z.uuid() });

/** What a new route can forget, and what the platform does then. */
@Controller('access')
export class AccessController extends Inherited {
  @Get('unmarked/:id')
  unmarked() {
    return 'reached';
  }

  @Public()
  @Get('forbidden/:id')
  forbidden(@Param('id', { schema: z.string() }) id: string) {
    throw new ForbiddenException(`Not for ${id}`);
  }

  @Public()
  @Get('checked/:shop/:id')
  checkedTogether(@Param({ schema: both }) ids: z.infer<typeof both>) {
    return ids;
  }

  @Public()
  @Post('unchecked/body')
  body(@Body() _body: unknown) {
    return 'reached';
  }

  @Public()
  @Post('unchecked/field')
  field(@Body('id') _id: unknown) {
    return 'reached';
  }

  @Public()
  @Post('unchecked/raw')
  raw(@RawBody() _body: unknown) {
    return 'reached';
  }

  @Public()
  @Get('unchecked/path/:shop/:id')
  path(@Param('shop', { schema: z.uuid() }) _shop: string, @Param('id') _id: string) {
    return 'reached';
  }

  @Public()
  @Get('unchecked/request/:id')
  request(@Req() _request: unknown) {
    return 'reached';
  }

  @Public()
  @Get('unchecked/forgotten/:shop/:id')
  forgotten(@Param('id', { schema: z.uuid() }) _id: string) {
    return 'reached';
  }

  @Public()
  @Get('unchecked/unnamed/:shop/:id')
  unnamed(@Param({ schema: both.pick({ id: true }) }) _ids: unknown) {
    return 'reached';
  }

  @Public()
  @Get('unchecked/record/:id')
  record(@Param({ schema: z.record(z.string(), z.string()) }) _ids: unknown) {
    return 'reached';
  }

  @Public()
  @Post('unchecked/wrapped')
  @Wrapped()
  wrapped(@Body() _body: unknown) {
    return 'reached';
  }
}
