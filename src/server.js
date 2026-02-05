/**
 * CrossPay Engine
 * 
 * Cross-border payment orchestration API.
 * Multi-currency processing, real-time FX, sanctions screening,
 * IBAN/SWIFT validation, full payment lifecycle management.
 * 
 * Author: Henry Wyndham
 * Stack: Fastify, PostgreSQL, Redis, Zod
 */

require("dotenv").config();

const fastify = require("fastify")({
  logger: {
    level: process.env.LOG_LEVEL || "info",
    transport: process.env.NODE_ENV !== "production"
      ? { target: "pino-pretty", options: { colorize: true } }
      : undefined
  },
  requestId: true,
  trustProxy: true
});

const { migrate, pool } = require("./db/migrate");
const { PaymentRepository } = require("./db/repositories/payments");
const { PaymentEngine } = require("./core/payment-engine");
const { FXService } = require("./core/fx-service");
const { SanctionsScreener } = require("./core/sanctions");
const paymentRoutes = require("./api/payments");
const healthRoutes = require("./api/health");

const PORT = parseInt(process.env.PORT || "3000");

async function build() {
  // Security plugins
  await fastify.register(require("@fastify/helmet"), {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        frameSrc: ["'none'"],
        objectSrc: ["'none'"]
      }
    }
  });
  
  await fastify.register(require("@fastify/cors"), {
    origin: process.env.ALLOWED_ORIGINS?.split(",") || false,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-ID", "X-Idempotency-Key"]
  });
  
  await fastify.register(require("@fastify/rate-limit"), {
    max: parseInt(process.env.RATE_LIMIT_MAX || "100"),
    timeWindow: parseInt(process.env.RATE_LIMIT_WINDOW_MS || "900000"),
    errorResponseBuilder: () => ({
      error: "RATE_LIMITED",
      message: "Too many requests. Please retry later."
    })
  });
  
  // Initialize services
  const fxService = new FXService({
    cacheTTLSeconds: parseInt(process.env.FX_CACHE_TTL_SECONDS || "300"),
    markupBps: parseInt(process.env.FX_MARKUP_BPS || "50")
  });
  
  const sanctionsScreener = new SanctionsScreener();
  await sanctionsScreener.loadLists();
  
  const paymentRepo = new PaymentRepository();
  
  const paymentEngine = new PaymentEngine({
    db: paymentRepo,
    fxService,
    sanctionsScreener,
    config: {
      maxAmount: parseInt(process.env.MAX_PAYMENT_AMOUNT || "1000000"),
      ttlHours: parseInt(process.env.PAYMENT_TTL_HOURS || "72")
    }
  });
  
  // API routes
  await fastify.register(paymentRoutes, {
    prefix: "/api/v1",
    paymentEngine
  });
  
  await fastify.register(healthRoutes, {
    prefix: "",
    db: pool
  });
  
  // Global error handler
  fastify.setErrorHandler((error, request, reply) => {
    fastify.log.error({
      error: error.message,
      stack: error.stack,
      requestId: request.id,
      url: request.url
    });
    
    reply.status(error.statusCode || 500).send({
      error: error.code || "INTERNAL_ERROR",
      message: process.env.NODE_ENV === "production"
        ? "An unexpected error occurred"
        : error.message
    });
  });
  
  return fastify;
}

async function start() {
  try {
    // Run migrations
    await migrate("up");
    fastify.log.info("Database migrations complete");
    
    // Build and start
    const app = await build();
    await app.listen({ port: PORT, host: "0.0.0.0" });
    
    fastify.log.info(`CrossPay Engine running on port ${PORT}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

// Graceful shutdown
const signals = ["SIGTERM", "SIGINT"];
for (const signal of signals) {
  process.on(signal, async () => {
    fastify.log.info(`${signal} received, shutting down`);
    await fastify.close();
    await pool.end();
    process.exit(0);
  });
}

start();

module.exports = { build };
