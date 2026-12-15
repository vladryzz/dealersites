import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Empty is fine for `prisma generate`; migrate commands fail clearly without it.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
