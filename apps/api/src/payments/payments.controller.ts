import { Body, Controller, Headers, Post, Req, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiTags,ApiHeader } from "@nestjs/swagger";
import { Response } from "express";
import { z } from "zod";
import { ZodPipe } from "../common/zod.pipe";
import { Public } from "../auth/auth.guard";
import { AuthUser } from "../auth/auth.types";
import { PaymentsService } from "./payments.service";

const mockSchema = z.object({ order_id: z.string().uuid() });

@ApiTags("payments")
@Controller("payments")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Public()
  @ApiHeader({name:"X-Signature",required:true})
  @Post("webhook")
  async webhook(
    @Req() req: { rawBody?: Buffer; body?: unknown },
    @Headers("x-signature") signature: string | undefined,
    @Res() res: Response,
  ) {
    const raw = req.rawBody ?? Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}));
    const result = await this.payments.handle(raw, signature);
    res.status(result.http).json(result.body);
  }

  @ApiBearerAuth()
  @Post("mock/complete")
  mock(@Req() req: { user: AuthUser }, @Body(new ZodPipe(mockSchema)) body: { order_id: string }) {
    return this.payments.mockComplete(req.user, body.order_id);
  }
}
