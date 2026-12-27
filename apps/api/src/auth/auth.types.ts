import { UserRole } from "@prisma/client";

export type AuthUser = {
  sub: string;
  role: UserRole;
  entity_id: string;
  name: string;
};

export const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  PLACED: ["ACCEPTED", "CANCELLED"],
  ACCEPTED: ["READY", "CANCELLED"],
  READY: ["PICKED_UP", "CANCELLED"],
  PICKED_UP: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};

export function canTransition(from: string, to: string) {
  return (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}
