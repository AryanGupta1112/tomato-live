import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { ZodPipe } from "../common/zod.pipe";
import { AuthService, loginSchema, registerSchema } from "./auth.service";
import { Public } from "./auth.guard";

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post("register")
  register(@Body(new ZodPipe(registerSchema)) body: unknown) {
    return this.auth.register(body as never);
  }

  @Public()
  @Post("login")
  login(@Body(new ZodPipe(loginSchema)) body: unknown) {
    return this.auth.login(body as never);
  }

  @ApiBearerAuth()
  @Get("me")
  me(@Req() req: { user: { sub: string; role: string; entity_id: string; name: string } }) {
    return { user: req.user };
  }
}
