import { RedisService } from "../infra/redis.service";
import { randomUUID } from "node:crypto";
import { Body, Controller, Post, Get, Req } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { Public } from "../auth/auth.guard";
import { AuthService } from "../auth/auth.service";
import { PrismaService } from "../infra/prisma.service";
import { getConfig } from "../config";
import { ApiError } from "../common/api-error";

const schema = z.object({
  riders: z.number().int().min(0).max(500),
  restaurants: z.number().int().min(0).max(100),
  customers: z.number().int().min(0).max(500),
  near: z
    .object({
      lat: z.number().min(-85).max(85),
      lng: z.number().min(-180).max(180),
    })
    .optional(),
  rider_capacity: z.number().int().min(1).max(10).default(2),
});

@Controller("eval")
export class EvalController {
  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  @Get("results")
  async results(@Req() req: { user: import("../auth/auth.types").AuthUser }) {
    if (!getConfig().evalEnabled || req.user.role !== "RESTAURANT")
      throw new ApiError(403, "FORBIDDEN", "Evaluation restaurant required.");
    return this.prisma.order.findMany({
      where: { restaurantId: req.user.entity_id },
      select: {
        id: true,
        total: true,
        status: true,
        readyAt: true,
        assignment: true,
        offers: { select: { status: true } },
      },
    });
  }
  @Public()
  @Post("actors")
  async actors(@Body() raw: unknown) {
    if (!getConfig().evalEnabled)
      throw new ApiError(
        404,
        "NOT_FOUND",
        "Evaluation endpoints are disabled.",
      );
    const input = schema.parse(raw);
    const make = async (role: UserRole, index: number) => {
      const user = await this.prisma.user.create({
        data: {
          email: `eval-${role.toLowerCase()}-${randomUUID()}-${index}@tomato.local`,
          passwordHash: "!eval",
          name: `Eval ${role} ${index}`,
          role,
        },
      });
      let entityId = user.id;
      if (role === UserRole.CUSTOMER)
        entityId = (
          await this.prisma.customer.create({ data: { userId: user.id } })
        ).id;
      if (role === UserRole.RIDER)
        entityId = (
          await this.prisma.rider.create({
            data: {
              userId: user.id,
              capacity: input.rider_capacity,
              lat: input.near?.lat,
              lng: input.near?.lng,
              status: "ONLINE",
              lastSeenAt: new Date(),
            },
          })
        ).id;
      if (role === UserRole.RIDER)
        await this.redis.ping(
          entityId,
          input.near?.lat ?? 28.6139,
          input.near?.lng ?? 77.209,
        );
      let menuItemId: string | undefined;
      if (role === UserRole.RESTAURANT) {
        const restaurant = await this.prisma.restaurant.create({
          data: {
            userId: user.id,
            name: `Eval Kitchen ${index}`,
            address: "Eval City",
            lat: input.near?.lat ?? 28.6139,
            lng: input.near?.lng ?? 77.209,
          },
        });
        entityId = restaurant.id;
        menuItemId = (
          await this.prisma.menuItem.create({
            data: {
              restaurantId: restaurant.id,
              name: "Eval meal",
              price: 499,
            },
          })
        ).id;
      }
      return {
        id: entityId,
        token: this.auth.sign({
          sub: user.id,
          role,
          entity_id: entityId,
          name: user.name,
        }),
        ...(role === UserRole.RIDER ? { capacity: input.rider_capacity } : {}),
      };
    };
    return {
      riders: await Promise.all(
        Array.from({ length: input.riders }, (_, i) => make(UserRole.RIDER, i)),
      ),
      restaurants: await Promise.all(
        Array.from({ length: input.restaurants }, (_, i) =>
          make(UserRole.RESTAURANT, i),
        ),
      ),
      customers: await Promise.all(
        Array.from({ length: input.customers }, (_, i) =>
          make(UserRole.CUSTOMER, i),
        ),
      ),
    };
  }
}
