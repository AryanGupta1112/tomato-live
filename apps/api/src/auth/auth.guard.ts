import { CanActivate, ExecutionContext, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { UserRole } from "@prisma/client";
import { ApiError } from "../common/api-error";
import { AuthUser } from "./auth.types";

export const IS_PUBLIC = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const ROLES_KEY = "roles";
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export function extractToken(req: { headers?: Record<string, string | string[] | undefined>; query?: Record<string, unknown> }) {
  const header = req.headers?.authorization ?? req.headers?.Authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) return header.slice(7).trim();
  return null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const token = extractToken(req);
    if (token) {
      try {
        req.user = this.jwt.verify(token) as AuthUser;
      } catch (err) {
        const name = (err as { name?: string }).name;
        req.authError =
          name === "TokenExpiredError"
            ? new ApiError(401, "AUTH_EXPIRED", "The access token has expired.")
            : new ApiError(401, "AUTH_INVALID", "The access token is invalid.");
      }
    }
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    if (req.authError) throw req.authError;
    if (!req.user) throw new ApiError(401, "AUTH_INVALID", "Authentication is required.");
    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (roles?.length && !roles.includes(req.user.role) && req.user.role !== "ADMIN") {
      throw new ApiError(403, "FORBIDDEN", "You do not have access to this resource.");
    }
    return true;
  }
}
