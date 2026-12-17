import {
  HttpException,
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { UserDocument } from '../users/schemas/user.schema';
import { Observable, tap } from 'rxjs';

@Injectable()
export class LogInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: UserDocument }>();
    const { method, path: url } = request;
    const user = request.user;
    const userId = user?._id?.toString() || 'anonymous';
    const userRole = user?.role || 'guest';
    const now = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const response = context.switchToHttp().getResponse<Response>();
          const duration = Date.now() - now;
          this.logger.log(
            `${method} ${url} | ${response.statusCode} | ${duration}ms | 👤 ${userId.slice(-6)} 🎭 ${userRole}`,
          );
        },
        error: (err: unknown) => {
          const duration = Date.now() - now;
          const status = err instanceof HttpException ? err.getStatus() : 500;
          this.logger.error(
            `${method} ${url} | ${status} | ${duration}ms | 👤 ${userId.slice(-6)} 🎭 ${userRole} | ❌ ${err instanceof Error ? err.name : 'Error'}`,
            status >= 500 && err instanceof Error ? err.stack : undefined,
          );
        },
      }),
    );
  }
}
