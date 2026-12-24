import express, { type ErrorRequestHandler } from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Telegraf } from "telegraf";
import type { AppConfig } from "./config.ts";
import { createAuthRouter, type AuthSessionDependencies } from "./auth/session-route.ts";
import { createProfileRouter } from "./auth/profile-route.ts";
import { createListingFeedRouter, type ListingFeedRepository } from "./listings/feed-route.ts";
import { createListingReadRouter, type ListingReadRepository } from "./listings/read-route.ts";
import { createListingCreateRouter, type ListingCreateRepository } from "./listings/create-route.ts";
import { createListingLifecycleRouter, type ListingLifecycleRepository } from "./listings/lifecycle-route.ts";
import { requireSession } from "./auth/session-token.ts";
import { createRateLimiter } from "./rate-limit.ts";
import { createAdminRouter, type AdminDashboardRepository } from "./admin/dashboard-route.ts";
import { createAdminListingsRouter, type AdminListingRepository } from "./admin/listings-route.ts";
import { requireActiveUser } from "./auth/active-user.ts";
import { createAdminUsersRouter, type AdminUserRepository } from "./admin/users-route.ts";

export interface AppDependencies {
  auth?: AuthSessionDependencies;
  listingFeedRepository?: ListingFeedRepository;
  listingReadRepository?: ListingReadRepository;
  listingCreateRepository?: ListingCreateRepository;
  listingLifecycleRepository?: ListingLifecycleRepository;
  adminDashboardRepository?: AdminDashboardRepository;
  adminListingRepository?: AdminListingRepository;
  adminUserRepository?: AdminUserRepository;
  notifyListingSeller?: (telegramUserId: string) => Promise<void>;
  checkDatabase?: () => Promise<unknown>;
  marketplaceWebhook?: { bot: Telegraf; secretToken: string };
  adminWebhook?: { bot: Telegraf; secretToken: string };
}

export function createApp(
  config: Pick<AppConfig, "rateLimitMax" | "rateLimitWindowMs">,
  dependencies: AppDependencies = {},
  clientBuildDirectory?: string,
) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  if (dependencies.marketplaceWebhook) {
    const path = "/telegram/marketplace";
    const handler = dependencies.marketplaceWebhook.bot.webhookCallback(path, {
      secretToken: dependencies.marketplaceWebhook.secretToken,
    });
    app.use((req, res, next) => req.method === "POST" && req.path === path
      ? handler(req, res, () => res.sendStatus(403))
      : next());
  }
  if (dependencies.adminWebhook) {
    const path = "/telegram/admin";
    const handler = dependencies.adminWebhook.bot.webhookCallback(path, {
      secretToken: dependencies.adminWebhook.secretToken,
    });
    app.use((req, res, next) => req.method === "POST" && req.path === path
      ? handler(req, res, () => res.sendStatus(403))
      : next());
  }
  app.use(createRateLimiter(config.rateLimitMax, config.rateLimitWindowMs));
  app.use("/api/v1/auth", createAuthRouter(dependencies.auth));
  app.use("/api/v1", requireSession(dependencies.auth?.sessionSecret, dependencies.auth?.now));
  app.use("/api/v1", requireActiveUser(dependencies.auth?.userRepository));
  app.use("/api/v1", createProfileRouter(dependencies.auth?.userRepository));
  app.use("/api/v1", createListingFeedRouter(dependencies.listingFeedRepository));
  app.use("/api/v1", createListingReadRouter(dependencies.listingReadRepository));
  app.use("/api/v1", createListingCreateRouter(dependencies.listingCreateRepository));
  app.use("/api/v1", createListingLifecycleRouter(dependencies.listingLifecycleRepository));
  app.use("/api/v1/admin/listings", createAdminListingsRouter(
    dependencies.auth?.userRepository,
    dependencies.adminListingRepository,
    dependencies.notifyListingSeller,
  ));
  app.use("/api/v1/admin/users", createAdminUsersRouter(dependencies.auth?.userRepository, dependencies.adminUserRepository));
  app.use("/api/v1/admin", createAdminRouter(dependencies.auth?.userRepository, dependencies.adminDashboardRepository));

  app.get("/health", async (_req, res) => {
    if (dependencies.checkDatabase) {
      try {
        await dependencies.checkDatabase();
      } catch {
        res.status(503).json({ status: "error" });
        return;
      }
    }
    res.status(200).json({ status: "ok" });
  });

  const clientIndex = clientBuildDirectory ? resolve(clientBuildDirectory, "index.html") : undefined;
  if (clientBuildDirectory && clientIndex && existsSync(clientIndex)) {
    app.use(express.static(clientBuildDirectory, { index: false, fallthrough: true }));
    app.get("/{*path}", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/telegram/")) return next();
      res.sendFile(clientIndex);
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "The requested resource was not found." },
    });
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    const status =
      typeof error === "object" && error !== null && "status" in error &&
      (error.status === 400 || error.status === 413)
        ? error.status
        : 500;
    const code = status === 400 ? "VALIDATION_ERROR" : status === 413 ? "PAYLOAD_TOO_LARGE" : "INTERNAL_ERROR";
    const message = status === 400
      ? "The request could not be accepted."
      : status === 413
        ? "The request exceeds the allowed size."
        : "An unexpected error occurred.";

    if (status === 500) console.error("Unhandled API error");
    res.status(status).json({ error: { code, message } });
  };

  app.use(errorHandler);
  return app;
}
