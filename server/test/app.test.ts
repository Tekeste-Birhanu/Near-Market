import request from "supertest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Telegraf } from "telegraf";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";

const testConfig = { rateLimitMax: 100, rateLimitWindowMs: 60_000 };

describe("API app", () => {
  it("responds to the health check without opening a port", async () => {
    const response = await request(createApp(testConfig)).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("uses the standard error envelope for unknown routes", async () => {
    const response = await request(createApp(testConfig)).get("/missing");

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("serves the built client on non-API paths without masking API 404s", async () => {
    const buildDirectory = mkdtempSync(join(tmpdir(), "near-market-client-"));
    try {
      mkdirSync(join(buildDirectory, "assets"));
      writeFileSync(join(buildDirectory, "index.html"), "<!doctype html><div id=\"root\"></div>");
      writeFileSync(join(buildDirectory, "assets", "app.js"), "window.ready = true;");
      const app = createApp(testConfig, {}, buildDirectory);

      expect((await request(app).get("/")).text).toContain("id=\"root\"");
      expect((await request(app).get("/profile")).text).toContain("id=\"root\"");
      expect((await request(app).get("/assets/app.js")).text).toContain("window.ready");
      const apiResponse = await request(app).get("/api/v1/missing");
      expect(apiResponse.status).toBe(503);
      expect(apiResponse.text).not.toContain("id=\"root\"");
    } finally {
      rmSync(buildDirectory, { recursive: true, force: true });
    }
  });

  it("accepts Telegram webhook updates only with the configured secret token", async () => {
    const bot = new Telegraf(`123456:${"a".repeat(35)}`);
    bot.botInfo = {
      id: 123456,
      is_bot: true,
      first_name: "Test",
      username: "test_bot",
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
    };
    const app = createApp(testConfig, {
      marketplaceWebhook: { bot, secretToken: "a-secret_token-123" },
    });
    const update = { update_id: 1 };

    expect((await request(app).post("/telegram/marketplace").send(update)).status).toBe(403);
    expect((await request(app)
      .post("/telegram/marketplace")
      .set("x-telegram-bot-api-secret-token", "a-secret_token-123")
      .send(update)).status).toBe(200);
  });

  it("returns a generic validation error for malformed JSON", async () => {
    const response = await request(createApp(testConfig))
      .post("/anything")
      .set("Content-Type", "application/json")
      .send("{");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: "The request could not be accepted." },
    });
    expect(JSON.stringify(response.body)).not.toContain("Unexpected end");
  });

  it("returns the API error envelope after the configured per-IP limit", async () => {
    const app = createApp({ rateLimitMax: 1, rateLimitWindowMs: 60_000 });

    expect((await request(app).get("/health")).status).toBe(200);
    const response = await request(app).get("/health");

    expect(response.status).toBe(429);
    expect(response.body).toEqual({
      error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please try again later." },
    });
    expect(response.headers["retry-after"]).toBeDefined();
  });

  it("does not let X-Forwarded-For values create new rate limit buckets", async () => {
    const app = createApp({ rateLimitMax: 1, rateLimitWindowMs: 60_000 });

    expect((await request(app).get("/health")).status).toBe(200);
    expect((await request(app).get("/health").set("X-Forwarded-For", "198.51.100.10")).status).toBe(429);
    const response = await request(app).get("/health").set("X-Forwarded-For", "198.51.100.10, 203.0.113.25");

    expect(response.status).toBe(429);
  });
});

describe("loadConfig", () => {
  it("uses safe defaults", () => {
    expect(loadConfig({})).toEqual({
      port: 3001,
      rateLimitWindowMs: 60_000,
      rateLimitMax: 100,
      marketplaceBotEnabled: false,
      telegramBotMode: "polling",
    });
  });

  it("reports invalid variable names without echoing values", () => {
    const secretishValue = "secret-value";
    let message = "";
    try {
      loadConfig({ PORT: secretishValue });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toBe("Invalid configuration for PORT");
    expect(message).not.toContain(secretishValue);
  });

  it("requires a sufficiently long session secret when configured", () => {
    expect(() => loadConfig({ SESSION_SECRET: "too-short" })).toThrow(
      "Invalid configuration for SESSION_SECRET",
    );
    expect(loadConfig({ SESSION_SECRET: "x".repeat(32) }).sessionSecret).toBe("x".repeat(32));
  });

  it("allows local API configuration without enabling or configuring a bot", () => {
    expect(loadConfig({ DATABASE_URL: "postgresql://localhost/near_market" }).marketplaceBotEnabled).toBe(false);
  });

  it("requires public URL and a secret token when webhook delivery is enabled", () => {
    const token = `123456:${"a".repeat(35)}`;
    const common = {
      TELEGRAM_BOT_MODE: "webhook",
      MARKETPLACE_BOT_ENABLED: "true",
      MARKETPLACE_BOT_TOKEN: token,
      MARKETPLACE_MINI_APP_URL: "https://mini.example.org/",
    };
    expect(() => loadConfig(common)).toThrow("Invalid configuration for PUBLIC_APP_URL");
    expect(() => loadConfig({ ...common, PUBLIC_APP_URL: "https://mini.example.org" })).toThrow(
      "Invalid configuration for MARKETPLACE_WEBHOOK_SECRET",
    );
    expect(loadConfig({
      ...common,
      PUBLIC_APP_URL: "https://mini.example.org",
      MARKETPLACE_WEBHOOK_SECRET: "a-secret_token-123",
    })).toMatchObject({
      telegramBotMode: "webhook",
      publicAppUrl: "https://mini.example.org/",
      marketplaceWebhookSecret: "a-secret_token-123",
    });
  });

  it("requires a valid server token and HTTPS Mini App URL when bot startup is enabled", () => {
    const token = `123456:${"a".repeat(35)}`;
    expect(() => loadConfig({ MARKETPLACE_BOT_ENABLED: "true" })).toThrow(
      "Invalid configuration for MARKETPLACE_BOT_TOKEN",
    );
    expect(() => loadConfig({
      MARKETPLACE_BOT_ENABLED: "true",
      MARKETPLACE_BOT_TOKEN: "not-a-token",
      MARKETPLACE_MINI_APP_URL: "https://mini.example.org/",
    })).toThrow("Invalid configuration for MARKETPLACE_BOT_TOKEN");
    expect(() => loadConfig({
      MARKETPLACE_BOT_ENABLED: "true",
      MARKETPLACE_BOT_TOKEN: token,
      MARKETPLACE_MINI_APP_URL: "http://localhost:5173",
    })).toThrow("Invalid configuration for MARKETPLACE_MINI_APP_URL");
    expect(loadConfig({
      MARKETPLACE_BOT_ENABLED: "true",
      MARKETPLACE_BOT_TOKEN: token,
      MARKETPLACE_MINI_APP_URL: "https://mini.example.org/",
    })).toMatchObject({
      marketplaceBotEnabled: true,
      marketplaceBotToken: token,
      marketplaceMiniAppUrl: "https://mini.example.org/",
    });
  });
});
