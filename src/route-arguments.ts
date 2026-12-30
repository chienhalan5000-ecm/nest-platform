import type { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';

export type RouteArgument = { data?: unknown; schema?: { shape?: object } };

/** The name Nest knows the handler by. `handler.name` is another one when a decorator has replaced the method. */
export function methodName(context: ExecutionContext): string {
  const handler = context.getHandler();
  for (let type = context.getClass().prototype as object; type; type = Object.getPrototypeOf(type) as object) {
    const methods = Object.entries(Object.getOwnPropertyDescriptors(type));
    const found = methods.find(([, { value }]) => value === handler);
    if (found) return found[0];
  }
  throw new Error('The handler is no method of its controller'); // refuses the request
}

/**
 * What a handler declares with decorators such as `@Body` and `@Query`. Nest has no public way to read it, so this uses
 * their metadata; test/access.test.ts and test/query.test.ts fail if that changes.
 */
export function routeArguments(context: ExecutionContext, ...types: RouteParamtypes[]): RouteArgument[] {
  const all = (Reflect.getMetadata(ROUTE_ARGS_METADATA, context.getClass(), methodName(context)) ?? {}) as Record<
    string,
    RouteArgument
  >;
  return Object.entries(all)
    .filter(([key]) => types.some((type) => key.startsWith(`${type}:`)))
    .map(([, argument]) => argument);
}
