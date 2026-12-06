import { STATUS_CODES } from "node:http";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";
import { ZodError } from "zod";
import type { AppDeps } from "./deps.js";
import { HttpError } from "./http.js";
import { FeatureUnavailableError } from "./unavailable.js";
import { authRoutes } from "./routes/auth.js";
import { courseRoutes } from "./routes/courses.js";
import { progressRoutes } from "./routes/progress.js";
import { pronunciationRoutes } from "./routes/pronunciation.js";
import { tutorRoutes } from "./routes/tutor.js";
import { sessionRoutes } from "./routes/sessions.js";
import { loadLearningSettings, type LearningSettings } from "./learning-settings.js";

/** Max upload size for pronunciation audio clips (see routes/pronunciation.ts). */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** The server process's logger options: level info, request lines off (see buildApp). */
export const SERVER_LOGGER = { level: "info" };

export interface BuildAppOptions {
  logger?: boolean | { level: string };
  /** Proxy addresses whose X-Forwarded-For is trusted; absent: none. */
  trustProxy?: string[];
  /** Limit on register, login and refresh per client address and route; absent: no limit. */
  authRateLimit?: { max: number; timeWindowMs: number };
  /** Limit on tutor translation per signed-in user; absent: no limit. */
  translateRateLimit?: { max: number; timeWindowMs: number };
  /** Origins allowed by CORS, compared as strings; an empty list allows none. Absent: any origin. */
  corsOrigins?: string[];
  /** Learning settings; absent: loadLearningSettings(process.env), read once here (an invalid value throws). */
  learningSettings?: LearningSettings;
}

export interface ServerSettings {
  AUTH_RATE_LIMIT_MAX: number;
  AUTH_RATE_LIMIT_WINDOW_SECONDS: number;
  TRUSTED_PROXIES: string;
}

/** Maps the server's settings to buildApp's options. */
export function serverOptions(settings: ServerSettings): BuildAppOptions {
  const options: BuildAppOptions = {
    logger: SERVER_LOGGER,
    authRateLimit: {
      max: settings.AUTH_RATE_LIMIT_MAX,
      timeWindowMs: settings.AUTH_RATE_LIMIT_WINDOW_SECONDS * 1000,
    },
    translateRateLimit: { max: 30, timeWindowMs: 60_000 },
  };
  const raw = settings.TRUSTED_PROXIES.trim();
  if (raw.toLowerCase() !== "none") {
    const list = raw.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
    if (list.length > 0) options.trustProxy = list;
  }
  return options;
}

/** Builds the Fastify app with injected deps so tests can supply fakes. */
export function buildApp(deps: AppDeps, options: BuildAppOptions = {}): FastifyInstance {
  const learningSettings = options.learningSettings ?? loadLearningSettings(process.env);
  const app = Fastify({ logger: options.logger ?? false, ...(options.trustProxy ? { trustProxy: options.trustProxy } : {}), logController: new LogController({ disableRequestLogging: true }) });

  app.register(cors, { origin: options.corsOrigins ?? true });
  app.register(helmet);
  if (options.authRateLimit || options.translateRateLimit) {
    app.register(rateLimit, {
      global: false,
      keyGenerator: (request) => request.ip,
    });
  }
  app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      reply.status(error.statusCode).send({ error: error.message });
      return;
    }
    if (error instanceof FeatureUnavailableError) {
      request.log.error(`${error.feature} is unavailable: ${error.missingKeys.join(", ")} not set`);
      reply.status(503).send({ error: error.message });
      return;
    }
    if (error instanceof ZodError) {
      reply.status(400).send({ error: "Validation error", issues: error.issues });
      return;
    }
    const status = (error as { statusCode?: unknown }).statusCode;
    if (typeof status === "number" && status >= 400 && status <= 499) {
      reply.status(status).send({ error: STATUS_CODES[status] ?? "Bad Request" });
      return;
    }
    request.log.error(error);
    reply.status(500).send({ error: "Internal server error" });
  });

  app.get("/health", async () => ({ ok: true }));

  // The rate-limit plugin loads after buildApp returns, so the auth routes are
  // declared in a plugin registered behind it, or its route hook would miss them.
  const authLimit = options.authRateLimit && {
    max: options.authRateLimit.max,
    timeWindow: options.authRateLimit.timeWindowMs,
  };
  if (authLimit) {
    app.register(async (instance) => authRoutes(instance, deps, authLimit));
  } else {
    authRoutes(app, deps);
  }
  courseRoutes(app, deps, learningSettings);
  progressRoutes(app, deps, learningSettings);
  sessionRoutes(app, deps, learningSettings);
  pronunciationRoutes(app, deps);
  const translateLimit = options.translateRateLimit && {
    max: options.translateRateLimit.max,
    timeWindow: options.translateRateLimit.timeWindowMs,
  };
  if (translateLimit) {
    app.register(async (instance) => tutorRoutes(instance, deps, translateLimit));
  } else {
    tutorRoutes(app, deps);
  }

  return app;
}
