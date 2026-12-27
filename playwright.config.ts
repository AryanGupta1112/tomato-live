import { defineConfig, devices } from "@playwright/test";
export default defineConfig({ testDir: "playwright", use: { baseURL: "http://localhost:3002", ...devices["Desktop Chrome"] }, reporter: "list" });
