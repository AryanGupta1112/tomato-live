import { RateLimitGuard } from "./common/rate-limit.guard";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Module, ValidationPipe } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import helmet from "helmet";
import { getConfig } from "./config";
import { PrismaService } from "./infra/prisma.service";
import { RedisService } from "./infra/redis.service";
import { AuthGuard } from "./auth/auth.guard";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { OrdersController } from "./orders/orders.controller";
import { OrdersService } from "./orders/orders.service";
import { PaymentsController } from "./payments/payments.controller";
import { PaymentsService } from "./payments/payments.service";
import { TrackingController } from "./tracking/tracking.controller";
import { TrackingService } from "./tracking/tracking.service";
import { ApiExceptionFilter, RequestLogInterceptor } from "./common/http";
import { EvalController } from "./eval/eval.controller";
import { RidersController } from "./riders/riders.controller";
import { SupportController } from "./support/support.controller";
import { CatalogController } from "./catalog/catalog.controller";
import { Public } from "./auth/auth.guard";
import { Controller, Get } from "@nestjs/common";

@Controller()
class HealthController {
  constructor(
    private db: PrismaService,
    private redis: RedisService,
  ) {}
  @Public() @Get("health") health() {
    return { status: "ok" };
  }
  @Public() @Get("ready") async ready() {
    await Promise.all([this.db.$queryRaw`SELECT 1`, this.redis.client.ping()]);
    return { status: "ready" };
  }
}

@Module({
  imports: [
    JwtModule.register({
      secret: getConfig().JWT_SECRET,
      signOptions: { expiresIn: getConfig().JWT_EXPIRES_IN as never },
    }),
  ],
  controllers: [
    HealthController,
    CatalogController,
    AuthController,
    OrdersController,
    PaymentsController,
    TrackingController,
    EvalController,
    RidersController,
    SupportController,
  ],
  providers: [
    PrismaService,
    RedisService,
    AuthService,
    OrdersService,
    PaymentsService,
    TrackingService,
    AuthGuard,
    RateLimitGuard,
  ],
})
class AppModule {}

async function bootstrap() {
  const cfg = getConfig();
  if(cfg.NODE_ENV==="production"){
    if(cfg.JWT_SECRET.length<32||/^(dev-|replace)/i.test(cfg.JWT_SECRET))throw Error("Private JWT_SECRET required");
    if(!process.env.PAYMENT_WEBHOOK_SECRET||cfg.PAYMENT_WEBHOOK_SECRET.startsWith("replace")||(!cfg.evalEnabled&&cfg.PAYMENT_WEBHOOK_SECRET==="whsec_aiopen_r2_test"))throw Error("Set a private payment secret or enable challenge mode");
  }
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    bufferLogs: true,
  });
  app.setGlobalPrefix("api");
  app.use(helmet());
  app.enableShutdownHooks();
  app.use(
    (
      req: import("express").Request,
      res: import("express").Response,
      next: import("express").NextFunction,
    ) => {
      const parts = req.path.split("/");
      if (
        ((["orders", "riders", "restaurants"].includes(parts[2]) && parts[3]) ||
          (parts[2] === "catalog" && parts[4])) &&
        [parts[2] === "catalog" ? parts[4] : parts[3], parts[5]].some(
          (x) => x && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(x),
        )
      )
        return res
          .status(400)
          .json({
            error: { code: "VALIDATION_ERROR", message: "Invalid identifier." },
          });
      next();
    },
  );
  app.enableCors({ origin: cfg.corsOrigins, credentials: true });
  app.useGlobalGuards(app.get(AuthGuard), app.get(RateLimitGuard));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new ApiExceptionFilter());
  app.useGlobalInterceptors(new RequestLogInterceptor());
  const docs = new DocumentBuilder()
    .setTitle("Tomato Live API")
    .setVersion("1.0")
    .addBearerAuth()
    .build();
  const spec=SwaggerModule.createDocument(app,docs);
  const id="00000000-0000-4000-8000-000000000010";
  const samples:Record<string,object>={
   "auth/register":{email:"buyer@example.org",name:"Buyer",password:"choose-a-password"},
   "auth/login":{email:"buyer@example.org",password:"choose-a-password"},
   "orders":{restaurant_id:id,items:[{menu_item_id:id,quantity:1}],delivery_address:"Connaught Place",delivery_lat:28.62,delivery_lng:77.21},
   "orders/{id}/status":{status:"ACCEPTED"},
   "riders/{id}/location":{lat:28.6139,lng:77.209},
   "payments/webhook":{id:"event-1",type:"payment.succeeded",data:{order_id:id,amount:499}},
   "payments/mock/complete":{order_id:id},
   "eval/actors":{riders:100,customers:50,restaurants:10,near:{lat:28.6139,lng:77.209},rider_capacity:2},
   "support/ask":{order_id:id,question:"Why is it late?"}
  };
  for(const [route,example] of Object.entries(samples)){
    const op=spec.paths["/api/"+route]?.post;
    if(op)op.requestBody={required:true,content:{"application/json":{schema:{type:"object"},example}}};
  }
  SwaggerModule.setup("docs",app,spec);
  await app.listen(cfg.PORT);
}

if (require.main === module) void bootstrap();
