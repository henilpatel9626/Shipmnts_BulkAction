import fs from "fs";
import path from "path";
import { parse } from "csv-parse/sync";
import { connectDatabase, disconnectDatabase } from "../src/config/database";
import { Contact } from "../src/models/contact.model";
import { logger } from "../src/config/logger";

const STATUSES = ["lead", "customer", "inactive"] as const;
const INSERT_BATCH_SIZE = 1000;

interface ContactSeed {
  accountId: string;
  name: string;
  email: string;
  age?: number;
  status: (typeof STATUSES)[number];
}

function parseArgs(): Record<string, string> {
  const args: Record<string, string> = {};
  for (const raw of process.argv.slice(2)) {
    const [key, value] = raw.replace(/^--/, "").split("=");
    args[key] = value ?? "true";
  }
  return args;
}

function generateContacts(accountId: string, count: number): ContactSeed[] {
  return Array.from({ length: count }, (_, i) => ({
    accountId,
    name: `Load Test Contact ${i}`,
    email: `loadtest.contact${i}@example.com`,
    age: 18 + (i % 60),
    status: STATUSES[i % STATUSES.length],
  }));
}

function importFromCsv(filePath: string, accountId: string): ContactSeed[] {
  const content = fs.readFileSync(filePath, "utf-8");
  const records: Array<Record<string, string>> = parse(content, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });

  return records.map((r) => ({
    accountId,
    name: r.name,
    email: r.email,
    age: r.age ? Number(r.age) : undefined,
    status: (STATUSES as readonly string[]).includes(r.status) ? (r.status as ContactSeed["status"]) : "lead",
  }));
}

async function main(): Promise<void> {
  const args = parseArgs();
  const accountId = args.accountId ?? "acc_demo";
  const count = args.count ? Number(args.count) : undefined;
  const reset = args.reset === "true";

  await connectDatabase();

  if (reset) {
    const { deletedCount } = await Contact.deleteMany({ accountId });
    logger.info(`Removed ${deletedCount} existing contacts for account '${accountId}'`);
  }

  const docs = count
    ? generateContacts(accountId, count)
    : importFromCsv(args.file ? path.resolve(process.cwd(), args.file) : path.resolve(process.cwd(), "data/sample-contacts.csv"), accountId);

  let inserted = 0;
  for (let i = 0; i < docs.length; i += INSERT_BATCH_SIZE) {
    const chunk = docs.slice(i, i + INSERT_BATCH_SIZE);
    await Contact.insertMany(chunk, { ordered: false });
    inserted += chunk.length;
  }

  logger.info(`Seeded ${inserted} contacts for account '${accountId}'`);
  await disconnectDatabase();
  process.exit(0);
}

main().catch((err) => {
  logger.error({ err }, "Seed failed");
  process.exit(1);
});
