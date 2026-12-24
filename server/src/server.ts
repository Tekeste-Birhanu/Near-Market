import { createApp } from "./app.ts";
import { ConfigurationError, loadConfig } from "./config.ts";
import { createDatabaseClient } from "./database.ts";
import { loadProjectEnv } from "./load-env.ts";
import { createPrismaUserRepository } from "./auth/user-repository.ts";
import { createMarketplaceBot } from "./bots/marketplace.ts";
import { createAdminBot } from "./bots/admin.ts";
import { createPrismaListingFeedRepository } from "./listings/feed-repository.ts";
import { createPrismaListingReadRepository } from "./listings/read-repository.ts";
import { createPrismaListingCreateRepository } from "./listings/create-repository.ts";
import { createPrismaListingLifecycleRepository } from "./listings/lifecycle-repository.ts";
import { createPrismaAdminDashboardRepository } from "./admin/dashboard-repository.ts";
import { createPrismaAdminListingRepository } from "./admin/listings-repository.ts";
import { createPrismaAdminUserRepository } from "./admin/users-repository.ts";
import { Telegraf } from "telegraf";
import { fileURLToPath } from "node:url";

async function startServer(): Promise<void> {
  loadProjectEnv();
  const config = loadConfig();
  const prisma = config.databaseUrl ? createDatabaseClient(config.databaseUrl) : undefined;
  const listingFeedRepository = prisma ? createPrismaListingFeedRepository(prisma) : undefined;
  const marketplaceBot = config.marketplaceBotEnabled && config.marketplaceBotToken && config.marketplaceMiniAppUrl
    ? createMarketplaceBot(
      config.marketplaceBotToken,
      config.marketplaceMiniAppUrl,
      prisma ? async (telegramUserId) => Boolean(await prisma.user.findUnique({ where: { telegramUserId: BigInt(telegramUserId) }, select: { isBlocked: true } }).then((user) => user?.isBlocked)) : undefined,
    )
    : undefined;
  const adminBot = config.adminBotEnabled && config.adminBotToken && config.adminMiniAppUrl
    ? createAdminBot(config.adminBotToken, config.adminMiniAppUrl)
    : undefined;
  const marketplaceTelegram = marketplaceBot?.telegram ?? (config.marketplaceBotToken ? new Telegraf(config.marketplaceBotToken).telegram : undefined);
  const app = createApp(config, {
    listingFeedRepository,
    listingReadRepository: prisma && listingFeedRepository
      ? createPrismaListingReadRepository(prisma, listingFeedRepository)
      : undefined,
    listingCreateRepository: prisma ? createPrismaListingCreateRepository(prisma) : undefined,
    listingLifecycleRepository: prisma ? createPrismaListingLifecycleRepository(prisma) : undefined,
    adminDashboardRepository: prisma ? createPrismaAdminDashboardRepository(prisma) : undefined,
    adminListingRepository: prisma ? createPrismaAdminListingRepository(prisma) : undefined,
    adminUserRepository: prisma ? createPrismaAdminUserRepository(prisma) : undefined,
    checkDatabase: prisma ? () => prisma.$queryRaw`SELECT 1` : undefined,
    notifyListingSeller: marketplaceTelegram
      ? (telegramUserId) => marketplaceTelegram.sendMessage(
        telegramUserId,
        "One of your listings was removed by a Near Market administrator.",
      ).then(() => undefined)
      : undefined,
    auth: {
      sessionSecret: config.sessionSecret,
      userRepository: prisma
        ? createPrismaUserRepository(prisma, config.initialAdminTelegramUserId)
        : undefined,
      botTokens: [config.marketplaceBotToken, config.adminBotToken].filter(
        (token): token is string => Boolean(token),
      ),
    },
    marketplaceWebhook: config.telegramBotMode === "webhook" && marketplaceBot && config.marketplaceWebhookSecret
      ? { bot: marketplaceBot, secretToken: config.marketplaceWebhookSecret }
      : undefined,
    adminWebhook: config.telegramBotMode === "webhook" && adminBot && config.adminWebhookSecret
      ? { bot: adminBot, secretToken: config.adminWebhookSecret }
      : undefined,
  }, fileURLToPath(new URL("../../client/dist/", import.meta.url)));

  const server = app.listen(config.port, () => {
    console.info(`API server listening on port ${config.port}`);
  });

  let isClosing = false;
  const closeServer = (signal?: NodeJS.Signals) => {
    if (isClosing) return;
    isClosing = true;
    if (config.telegramBotMode === "polling") {
      for (const bot of [marketplaceBot, adminBot]) {
        if (!bot) continue;
        try {
          bot.stop(signal ?? "SIGTERM");
        } catch {
          // The bot may not have finished starting when the service is stopped.
        }
      }
    }
    const forceExit = setTimeout(() => process.exit(process.exitCode ?? 1), 5000);
    forceExit.unref();
    server.close(() => {
      clearTimeout(forceExit);
      void prisma?.$disconnect().finally(() => process.exit(process.exitCode ?? 0));
      if (!prisma) process.exit(process.exitCode ?? 0);
    });
  };
  process.once("SIGINT", () => closeServer("SIGINT"));
  process.once("SIGTERM", () => closeServer("SIGTERM"));

  if (marketplaceBot && config.marketplaceBotToken && config.marketplaceMiniAppUrl) {
    const start = config.telegramBotMode === "webhook"
      ? marketplaceBot.telegram.setWebhook(new URL("telegram/marketplace", config.publicAppUrl).toString(), {
        secret_token: config.marketplaceWebhookSecret,
        allowed_updates: ["message", "callback_query"],
      })
      : marketplaceBot.telegram.getMe().then(({ username }) => {
        console.info(`Marketplace bot token loaded for @${username ?? "unknown"}.`);
        return marketplaceBot.launch();
      });
    void start
      .then(() => {
        if (config.telegramBotMode === "webhook") console.info("Marketplace bot webhook configured.");
      })
      .catch((error: unknown) => {
        const telegramError = error as {
          response?: { error_code?: number; description?: string };
          code?: string;
        };
        console.error("Marketplace bot failed to connect.", {
          telegramCode: telegramError.response?.error_code,
          telegramDescription: telegramError.response?.description,
          networkCode: telegramError.code,
        });
        if (config.telegramBotMode === "webhook") {
          process.exitCode = 1;
          closeServer();
        }
      });
  }

  if (adminBot && config.adminBotToken && config.adminMiniAppUrl) {
    const start = config.telegramBotMode === "webhook"
      ? adminBot.telegram.setWebhook(new URL("telegram/admin", config.publicAppUrl).toString(), {
        secret_token: config.adminWebhookSecret,
        allowed_updates: ["message", "callback_query"],
      })
      : adminBot.telegram.getMe().then(({ username }) => {
        console.info(`Admin bot token loaded for @${username ?? "unknown"}.`);
        return adminBot.launch();
      });
    void start
      .then(() => {
        if (config.telegramBotMode === "webhook") console.info("Admin bot webhook configured.");
      })
      .catch((error: unknown) => {
        const telegramError = error as {
          response?: { error_code?: number; description?: string };
          code?: string;
        };
        console.error("Admin bot failed to connect.", {
          telegramCode: telegramError.response?.error_code,
          telegramDescription: telegramError.response?.description,
          networkCode: telegramError.code,
        });
        if (config.telegramBotMode === "webhook") {
          process.exitCode = 1;
          closeServer();
        }
      });
  }
}

startServer().catch((error: unknown) => {
  if (error instanceof ConfigurationError) {
    console.error(error.message);
  } else {
    console.error("Server startup failed.");
  }
  process.exitCode = 1;
});
