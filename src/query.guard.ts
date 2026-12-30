import { type CanActivate, type ExecutionContext, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import type { NodeRequest } from '@nestjs/platform-node';
import { routeArguments } from './route-arguments.js';

/**
 * Refuses every query parameter that the handler does not declare with `@Query('name')` or with the keys of
 * `@Query({ schema: z.object(...) })`. A handler without `@Query` takes none.
 */
@Injectable()
export class QueryGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const declared = routeArguments(context, RouteParamtypes.QUERY).flatMap(({ data, schema }) =>
      typeof data === 'string' ? data : Object.keys(schema?.shape ?? {}),
    );

    const { query } = context.switchToHttp().getRequest<NodeRequest>();
    const unknown = Object.keys(query).filter((name) => !declared.includes(name));
    if (unknown.length > 0) {
      throw new UnprocessableEntityException(unknown.map((name) => `${name}: unknown query parameter`));
    }
    return true;
  }
}
