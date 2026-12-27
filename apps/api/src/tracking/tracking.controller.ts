import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { AuthUser } from "../auth/auth.types";
import { TrackingService } from "./tracking.service";

@ApiTags("tracking")
@ApiBearerAuth()
@Controller("orders")
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  @Get(":id/track")
  async track(@Param("id") id: string, @Req() req: { user: AuthUser; on: (event: string, cb: () => void) => void }, @Res() res: Response) {
    const snapshot = await this.tracking.buildSnapshot(id, req.user);
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    send("snapshot", snapshot);
    res.write("retry: 3000\n\n");
    const unsubscribe = this.tracking.subscribe(id, (event) => {
      const type = typeof event === "object" && event && "type" in event ? String((event as { type: string }).type) : "update";
      send(type, event);
    });
    const expires=(req.user as AuthUser & {exp:number}).exp*1000;
    const heartbeat = setInterval(() => {
      if(Date.now()>=expires){res.end();return}
      void this.tracking.buildSnapshot(id,req.user).then(d=>{if(!res.writableEnded)send("snapshot",d)}).catch(()=>res.end());
      send("heartbeat", { type: "heartbeat", ts: new Date().toISOString() });
    }, 15000);
    const close = () => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    req.on("close", close);
    res.on("close", close);
    await new Promise<void>((resolve) => {
      req.on("close", () => resolve());
    });
  }
}
