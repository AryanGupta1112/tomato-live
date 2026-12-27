import {ZodError} from "zod";
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from "@nestjs/common";
import { Observable, tap } from "rxjs";
import { ApiError, errorBody } from "./api-error";

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger("http");

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    if (res.headersSent) return;
    if(exception instanceof ZodError)return res.status(400).json(errorBody("VALIDATION_ERROR",exception.issues[0].message));
    if(exception instanceof ApiError)return res.status(exception.getStatus()).json(exception.getResponse());
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const message = typeof body === "string" ? body : "Request failed.";
      res.status(status).json(errorBody("REQUEST_FAILED", message));
      return;
    }
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json(errorBody("INTERNAL", "Something went wrong."));
  }
}

@Injectable()
export class RequestLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger("http");

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const started = Date.now();
    const path = String(req.originalUrl ?? req.url ?? "").replace(/access_token=[^&]+/g, "access_token=redacted");
    return next.handle().pipe(
      tap({
        next: () => {
          const res = context.switchToHttp().getResponse();
          this.logger.log(
            JSON.stringify({
              method: req.method,
              path,
              status: res.statusCode,
              ms: Date.now() - started,
            }),
          );
        },
      }),
    );
  }
}
