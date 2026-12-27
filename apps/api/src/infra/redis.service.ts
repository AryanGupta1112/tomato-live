import { Injectable, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import { getConfig } from "../config";

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;
  readonly prefix: string;

  constructor() {
    const cfg = getConfig();
    this.prefix = cfg.REDIS_PREFIX;
    this.client = new Redis(cfg.REDIS_URL, { maxRetriesPerRequest: null });
  }

  key(name: string) {
    return `${this.prefix}:${name}`;
  }

  async ping(id:string,lat:number,lng:number) {
    const c=getConfig(), now=Date.now();
    const result=await this.client.multi()
      .geoadd(this.key("geo:riders"),lng,lat,id)
      .set(this.key("presence:rider:"+id),String(now),"EX",c.RIDER_OFFLINE_TIMEOUT_SECONDS)
      .zadd(this.key("seen"),now,id)
      .set(this.key("sample:"+id),"1","EX",c.RIDER_LOCATION_SAMPLE_SECONDS,"NX")
      .exec();
    if(!result||result.some(([err])=>err))throw Error("Location write failed");
    return !!result[3][1];
  }

  duplicate() {
    return this.client.duplicate();
  }

  async onModuleDestroy() {
    await this.client.quit();
  }
}
