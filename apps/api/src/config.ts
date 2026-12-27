import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.string().default("development"),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  REDIS_PREFIX: z.string().default("tomato"),
  BULL_PREFIX: z.string().default("tomato"),
  JWT_SECRET: z.string().min(8).default("dev-only-change-me-please"),
  JWT_EXPIRES_IN: z.string().default("12h"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  ENABLE_EVAL_ENDPOINTS: z.string().default("false"),
  PAYMENT_WEBHOOK_SECRET: z.string().min(8).default("whsec_aiopen_r2_test"),
  PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().default(300),
  PAYMENT_MOCK_ENABLED: z.string().optional(),
  DISPATCH_OFFER_TIMEOUT_SECONDS: z.coerce.number().default(30),
  DISPATCH_SEARCH_RADIUS_KM: z.coerce.number().default(4),
  DISPATCH_MAX_RADIUS_KM: z.coerce.number().default(12),
  RIDER_OFFLINE_TIMEOUT_SECONDS: z.coerce.number().default(60),
  RIDER_LOCATION_INTERVAL_SECONDS: z.coerce.number().default(5),
  RIDER_LOCATION_SAMPLE_SECONDS: z.coerce.number().default(30),
  ETA_SPEED_KMH: z.coerce.number().default(25),
  ETA_ROAD_FACTOR: z.coerce.number().default(1.35),
  ROUTING_PROVIDER_URL: z.string().optional().default(""),
  OLLAMA_URL: z.string().optional().default(""),
  OLLAMA_MODEL: z.string().optional().default("llama3.2"),
  OPENAI_BASE_URL: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().optional().default(""),
  OPENAI_MODEL: z.string().optional().default("gpt-4o-mini"),
  RATE_LIMIT_DISABLED: z.string().default("false"),
  CITY_LAT: z.coerce.number().default(28.6139),
  CITY_LNG: z.coerce.number().default(77.209),
  LOG_LEVEL: z.string().default("log"),
  RUN_WORKER: z.string().default("false"),
});

export type AppConfig = z.infer<typeof envSchema> & {
  evalEnabled: boolean;
  mockPayments: boolean;
  rateLimitDisabled: boolean;
  corsOrigins: string[];
};

let cached: AppConfig | null = null;

export function getConfig(): AppConfig {
  if (cached) return cached;
  const parsed = envSchema.parse(process.env);
  const mockFlag = parsed.PAYMENT_MOCK_ENABLED;
  const mockPayments =
    mockFlag !== "false" && parsed.NODE_ENV !== "production";
  cached = {
    ...parsed,
    evalEnabled: parsed.ENABLE_EVAL_ENDPOINTS === "true",
    mockPayments,
    rateLimitDisabled: parsed.RATE_LIMIT_DISABLED === "true",
    corsOrigins: parsed.CORS_ORIGINS.split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
  return cached;
}

export function resetConfigForTests() {
  cached = null;
}
