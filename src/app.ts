import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { readFileSync } from "node:fs";
import path from "node:path";
import swaggerUi from "swagger-ui-express";
import { parse } from "yaml";
import { API_PREFIX } from "./config/api";
import { env } from "./config/env";
import { errorHandler } from "./middleware/error.middleware";
import { healthCheckLimiter } from "./middleware/health.rate-limit";
import authRoutes from "./modules/auth/auth.routes";
import catalogRoutes from "./modules/catalog/catalog.routes";
import ordersRoutes from "./modules/orders/orders.routes";
import usersRoutes from "./modules/users/users.routes";

const openApiYaml = readFileSync(
  path.resolve(process.cwd(), "docs/openapi.yaml"),
  "utf8",
);
const openApiDocument = parse(openApiYaml);

export function createApp() {
  const app = express();
  app.set("trust proxy", 3);

  const apiRouter = express.Router();

  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
  // Seat inventory is created in bounded batches and can exceed small profile payloads.
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  apiRouter.get("/health", healthCheckLimiter, (_request, response) => {
    response.json({ ok: true });
  });
  apiRouter.get("/openapi.json", (_request, response) => {
    response.json(openApiDocument);
  });
  apiRouter.get("/openapi.yaml", (_request, response) => {
    response.type("application/yaml").send(openApiYaml);
  });
  apiRouter.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  apiRouter.use("/auth", authRoutes);
  apiRouter.use("/users", usersRoutes);
  apiRouter.use("/orders", ordersRoutes);
  apiRouter.use("/", catalogRoutes);
  app.use(API_PREFIX, apiRouter);

  app.use(errorHandler);
  return app;
}
