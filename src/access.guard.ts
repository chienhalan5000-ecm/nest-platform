import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum.js';
import type { NodeRequest } from '@nestjs/platform-node';
import { methodName, routeArguments } from './route-arguments.js';

const PUBLIC = 'ecm:public';

/** Everybody may call this route, also without logging in. For one method only: a whole controller would open its next route too. */
export const Public = (): MethodDecorator => SetMetadata(PUBLIC, true);

/** A new route is closed until it says who may call it, and refuses to work while its input is not checked. */
@Injectable()
export class AccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!Reflect.getMetadata(PUBLIC, context.getHandler())) throw new UnauthorizedException();

    const { params } = context.switchToHttp().getRequest<NodeRequest>();
    const input = routeArguments(context, RouteParamtypes.BODY, RouteParamtypes.RAW_BODY, RouteParamtypes.PARAM);
    const declared = routeArguments(context, RouteParamtypes.PARAM).flatMap(({ data, schema }) =>
      typeof data === 'string' ? data : Object.keys(schema?.shape ?? {}),
    );
    if (input.some(({ schema }) => !schema) || Object.keys(params).some((name) => !declared.includes(name))) {
      throw new Error(`${context.getClass().name}.${methodName(context)}: a body or path parameter has no schema`);
    }
    return true;
  }
}
