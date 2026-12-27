import { Body, Controller, Get, Headers, Param, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiTags,ApiHeader } from "@nestjs/swagger";
import { OrderStatus } from "@prisma/client";
import { ZodPipe } from "../common/zod.pipe";
import { AuthUser } from "../auth/auth.types";
import { OrdersService, createOrderSchema, statusSchema } from "./orders.service";
import { TrackingService } from "../tracking/tracking.service";

@ApiTags("orders")
@ApiBearerAuth()
@Controller("orders")
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly tracking: TrackingService,
  ) {}

  @ApiHeader({name:'Idempotency-Key',required:false})
  @Post()
  async create(
    @Req() req: { user: AuthUser; rawBody?: Buffer },
    @Body(new ZodPipe(createOrderSchema)) body: unknown,
    @Headers("idempotency-key") idempotencyKey?: string,
  ) {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(body));
    const order = await this.orders.create(req.user, body as never, raw, idempotencyKey?.trim() || undefined);
    return order;
  }

  @Get()
  list(@Req() req: { user: AuthUser }) {
    return this.orders.listFor(req.user);
  }

  @Post(":id/status")
  async status(
    @Param("id") id: string,
    @Req() req: { user: AuthUser },
    @Body(new ZodPipe(statusSchema)) body: { status: OrderStatus; reason?: string },
  ) {
    const order = await this.orders.transition(id, body.status, req.user, body.reason);
    await this.tracking.publish(id, {
      type: body.status === "DELIVERED" ? "delivered" : "status",
      order,
      status: order.status,
      at: new Date().toISOString(),
    });
    return order;
  }

  @Get(":id")
  get(@Param("id") id: string, @Req() req: { user: AuthUser }) {
    return this.orders.get(id, req.user);
  }
}
