import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { ApiError } from "./api-error";
import { getConfig } from "../config";
import { RedisService } from "../infra/redis.service";

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly redis: RedisService) {}

  async canActivate(context: ExecutionContext) {
    const cfg = getConfig();
    if (cfg.rateLimitDisabled) return true;
    const req = context.switchToHttp().getRequest();
    const path = String(req.path ?? req.url ?? "");
    if (path.includes("/health") || path.includes("/ready") || path.includes("/docs")) return true;
    const user = req.user as { role?: string; sub?: string } | undefined;
    let limit = 180;
    let windowSec = 60;
    if (path.includes("/location")) {
      limit = 40;
      windowSec = 60;
    } else if (path.includes("/auth/")) {
      limit = 20;
      windowSec = 60;
    } else if (path.includes("/support/ask")) {
      limit = 20;
      windowSec = 60;
    } else if (path.includes("/payments/webhook")) {
      limit = 1200;
      windowSec = 60;
    }
    const identity = user?.sub ? `${user.role}:${user.sub}` : `ip:${req.ip}`;
    const bucket = Math.floor(Date.now() / (windowSec * 1000));
    const key = this.redis.key(`rl:${identity}:${req.route?.path??path}:${bucket}`);
    const count = Number(await this.redis.client.eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",1,key,windowSec+1));
    if (count > limit) {
      throw new ApiError(429, "RATE_LIMITED", "Too many requests. Try again shortly.");
    }
    return true;
  }
}
