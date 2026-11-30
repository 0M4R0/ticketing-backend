import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const testDirectory = mkdtempSync(path.join(os.tmpdir(), "ticketing-health-"));

let closeDatabase: typeof import("../src/config/database").closeDatabase;
let createApp: typeof import("../src/app").createApp;
let server: import("node:http").Server;
let healthUrl: string;

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.PORT = "10000";
  process.env.CLIENT_URL = "http://localhost:3000";
  process.env.DB_PATH = path.join(testDirectory, "health.test.db");
  process.env.JWT_ACCESS_SECRET = "health-test-secret-at-least-32-characters";
  process.env.ACCESS_TOKEN_TTL = "15m";
  process.env.REFRESH_TOKEN_TTL_DAYS = "30";
  process.env.ORDER_TTL_MINUTES = "15";

  ({ closeDatabase } = await import("../src/config/database"));
  ({ createApp } = await import("../src/app"));
  await new Promise<void>((resolve) => {
    server = createApp().listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  healthUrl = `http://127.0.0.1:${address.port}/api/v1/health`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  closeDatabase();
  rmSync(testDirectory, { recursive: true, force: true });
});

test("health endpoint allows 60 checks per minute and rejects the next", async () => {
  for (let check = 0; check < 60; check += 1) {
    const response = await fetch(healthUrl);
    assert.equal(response.status, 200);
  }

  const limitedResponse = await fetch(healthUrl);
  assert.equal(limitedResponse.status, 429);
  assert.equal(limitedResponse.headers.get("ratelimit-limit"), "60");
  assert.deepEqual(await limitedResponse.json(), {
    error: "Too many health checks. Please try again later.",
  });
});
