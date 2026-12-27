import { Controller, Get, Param } from "@nestjs/common";
import { Public } from "../auth/auth.guard";
import { PrismaService } from "../infra/prisma.service";

@Controller("catalog")
export class CatalogController {
  constructor(private readonly prisma: PrismaService) {}
  @Get("restaurants/:id")
  async menu(@Param("id") id:string){
    return {menu:await this.prisma.menuItem.findMany({where:{restaurantId:id,available:true},select:{id:true,name:true,price:true}})};
  }
  @Public()
  @Get("restaurants")
  async restaurants() {
    const rows = await this.prisma.restaurant.findMany({ where:{user:{email:{not:{endsWith:'@tomato.local'}}}}, include: { menuItems: { where: { available: true }, orderBy: { name: "asc" } } }, orderBy: { name: "asc" } });
    return { restaurants: rows.map((r) => ({ id: r.id, name: r.name, cuisine: r.cuisine, address: r.address, lat: r.lat, lng: r.lng, menu: r.menuItems.map((m) => ({ id: m.id, name: m.name, description: m.description, price: m.price })) })) };
  }
}
