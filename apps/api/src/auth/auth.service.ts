import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { ApiError } from "../common/api-error";
import { PrismaService } from "../infra/prisma.service";
import { AuthUser } from "./auth.types";

export const registerSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(8).max(72),
  name: z.string().min(2).max(80),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(72),
});

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  sign(user: AuthUser) {
    return this.jwt.sign(user);
  }

  async register(input: z.infer<typeof registerSchema>) {
    const existing = await this.prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (existing) throw new ApiError(409, "EMAIL_TAKEN", "An account with that email already exists.");
    const passwordHash = await bcrypt.hash(input.password, 10);
    const user = await this.prisma.user.create({
      data: {
        email: input.email.toLowerCase(),
        passwordHash,
        name: input.name,
        role: UserRole.CUSTOMER,
        customer: { create: {} },
      },
      include: { customer: true },
    });
    const auth: AuthUser = {
      sub: user.id,
      role: user.role,
      entity_id: user.customer!.id,
      name: user.name,
    };
    return { access_token: this.sign(auth), user: this.publicUser(auth, user.email) };
  }

  async login(input: z.infer<typeof loginSchema>) {
    const user = await this.prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
      include: { customer: true, restaurant: true, rider: true },
    });
    if (!user) throw new ApiError(401, "AUTH_INVALID", "Email or password is incorrect.");
    const ok = await bcrypt.compare(input.password, user.passwordHash);
    if (!ok) throw new ApiError(401, "AUTH_INVALID", "Email or password is incorrect.");
    const entityId =
      user.role === "CUSTOMER"
        ? user.customer?.id
        : user.role === "RESTAURANT"
          ? user.restaurant?.id
          : user.role === "RIDER"
            ? user.rider?.id
            : user.id;
    if (!entityId) throw new ApiError(401, "AUTH_INVALID", "This account is missing a role profile.");
    const auth: AuthUser = { sub: user.id, role: user.role, entity_id: entityId, name: user.name };
    return { access_token: this.sign(auth), user: this.publicUser(auth, user.email) };
  }

  private publicUser(auth: AuthUser, email: string) {
    return { id: auth.sub, email, name: auth.name, role: auth.role, entity_id: auth.entity_id };
  }
}
