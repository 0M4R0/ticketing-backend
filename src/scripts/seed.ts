import bcrypt from "bcrypt";
import { randomUUID } from "node:crypto";
import { closeDatabase, db } from "../config/database";
import { env } from "../config/env";

const DEFAULT_ADMIN_EMAIL = "admin@admin.com";
const DEFAULT_ADMIN_PASSWORD = "admin12345";
const BCRYPT_ROUNDS = 10;

async function seedDefaultAdmin(): Promise<void> {
  if (env.NODE_ENV === "production" && !env.SEED_DEFAULT_ADMIN) {
    console.info(
      "Skipping default admin seed; set SEED_DEFAULT_ADMIN=true to enable it.",
    );
    return;
  }

  const existingAdmin = db
    .prepare(
      "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND deleted_at IS NULL",
    )
    .get(DEFAULT_ADMIN_EMAIL) as { id: string } | undefined;
  if (existingAdmin) {
    console.info(
      `Default admin ${DEFAULT_ADMIN_EMAIL} already exists; leaving it unchanged.`,
    );
    return;
  }

  const passwordHash = await bcrypt.hash(
    DEFAULT_ADMIN_PASSWORD,
    BCRYPT_ROUNDS,
  );

  const seed = db.transaction(() => {
    const existing = db
      .prepare(
        "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND deleted_at IS NULL",
      )
      .get(DEFAULT_ADMIN_EMAIL) as { id: string } | undefined;

    if (existing) {
      return { id: existing.id, created: false };
    }

    const id = randomUUID();
    db.prepare(
      `INSERT INTO users (id, name, email, password_hash, role, status)
       VALUES (?, ?, ?, ?, 'admin', 'active')`,
    ).run(id, "Default Admin", DEFAULT_ADMIN_EMAIL, passwordHash);
    return { id, created: true };
  });

  const result = seed.immediate();
  if (result.created) {
    console.info(`Seeded default admin ${DEFAULT_ADMIN_EMAIL} (${result.id}).`);
  } else {
    console.info(
      `Default admin ${DEFAULT_ADMIN_EMAIL} already exists; leaving it unchanged.`,
    );
  }
}

seedDefaultAdmin()
  .catch((error: unknown) => {
    console.error("Failed to seed default admin:", error);
    process.exitCode = 1;
  })
  .finally(closeDatabase);
