import { PrismaClient, UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";
const prisma = new PrismaClient();
async function main() {
  if (process.env.NODE_ENV === "production")
    throw Error("Demo accounts are development only");
  const hash = await bcrypt.hash("tomato-demo-123", 10);
  for (const role of ["CUSTOMER", "ADMIN"] as const) {
    const email = role.toLowerCase() + "@tomato.live";
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        name: "Demo " + role,
        role,
        passwordHash: hash,
        ...(role === "CUSTOMER" ? { customer: { create: {} } } : {}),
      },
    });
  }
  const zone = await prisma.zone.upsert({
    where: { id: "00000000-0000-0000-0000-000000000001" },
    update: {},
    create: {
      id: "00000000-0000-0000-0000-000000000001",
      name: "Central Delhi",
      lat: 28.6139,
      lng: 77.209,
      radiusKm: 8,
    },
  });
  const restaurantUser = await prisma.user.upsert({
    where: { email: "restaurant@tomato.live" },
    update: {},
    create: {
      email: "restaurant@tomato.live",
      passwordHash: hash,
      name: "Demo Kitchen",
      role: UserRole.RESTAURANT,
    },
  });
  const restaurant = await prisma.restaurant.upsert({
    where: { userId: restaurantUser.id },
    update: {},
    create: {
      userId: restaurantUser.id,
      name: "Demo Kitchen",
      cuisine: "North Indian",
      address: "Connaught Place, New Delhi",
      lat: 28.6315,
      lng: 77.2167,
      zoneId: zone.id,
    },
  });
  await prisma.menuItem.upsert({
    where: { id: "00000000-0000-4000-8000-000000000010" },
    update: {},
    create: {
      id: "00000000-0000-4000-8000-000000000010",
      restaurantId: restaurant.id,
      name: "Tomato Butter Paneer",
      description: "Creamy house special",
      price: 299,
    },
  });
  const riderUser = await prisma.user.upsert({
    where: { email: "rider@tomato.live" },
    update: {},
    create: {
      email: "rider@tomato.live",
      passwordHash: hash,
      name: "Demo Rider",
      role: UserRole.RIDER,
    },
  });
  await prisma.rider.upsert({
    where: { userId: riderUser.id },
    update: {},
    create: {
      userId: riderUser.id,
      capacity: 2,
      status: "ONLINE",
      lat: 28.6139,
      lng: 77.209,
      zoneId: zone.id,
      lastSeenAt: new Date(),
    },
  });
  console.log("Seeded Tomato Live demo accounts. Password: tomato-demo-123");
}
main().finally(() => prisma.$disconnect());
