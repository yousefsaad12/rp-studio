import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createPrismaClient } from '../../server/db.js';

const scenarioDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(scenarioDir, 'package.json'));
const prismaPackagePath = require.resolve('prisma/package.json');
const prismaPackage = JSON.parse(fs.readFileSync(prismaPackagePath, 'utf8'));
const prismaCli = path.resolve(path.dirname(prismaPackagePath), prismaPackage.bin.prisma);
const schemaPath = path.join(scenarioDir, 'prisma', 'schema.prisma');

const RM_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 50 };

let templateDir = null;
let templateDbPath = null;

function ensureMigratedTemplateDb() {
  if (templateDbPath && fs.existsSync(templateDbPath)) {
    return templateDbPath;
  }
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Prisma schema not found: ${schemaPath}`);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-studio-prisma-tpl-'));
  const dbPath = path.join(dir, 'template.db');
  const databaseUrl = `file:${dbPath.replace(/\\/g, '/')}`;

  const migration = spawnSync(
    process.execPath,
    [prismaCli, 'migrate', 'deploy', '--schema', schemaPath],
    {
      cwd: scenarioDir,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: databaseUrl },
    },
  );

  if (migration.error || migration.status !== 0) {
    fs.rmSync(dir, RM_OPTIONS);
    const output = `${migration.stdout || ''}\n${migration.stderr || ''}`.trim();
    throw new Error(
      `Could not migrate isolated Prisma test database${migration.error ? `: ${migration.error.message}` : ''}${output ? `\n${output}` : ''}`,
    );
  }

  templateDir = dir;
  templateDbPath = dbPath;

  process.once('exit', () => {
    if (templateDir) {
      try {
        fs.rmSync(templateDir, RM_OPTIONS);
      } catch {
        // Best-effort temp cleanup on process exit
      }
    }
  });

  return templateDbPath;
}

export async function createPrismaTestContext() {
  const sourceDbPath = ensureMigratedTemplateDb();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-studio-prisma-'));
  const databasePath = path.join(tempDir, 'test.db');
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(`${sourceDbPath}${suffix}`)) {
      fs.copyFileSync(`${sourceDbPath}${suffix}`, `${databasePath}${suffix}`);
    }
  }
  const databaseUrl = `file:${databasePath.replace(/\\/g, '/')}`;

  const prisma = createPrismaClient({ url: databaseUrl });
  try {
    await prisma.$connect();
  } catch (error) {
    await prisma.$disconnect().catch(() => {});
    fs.rmSync(tempDir, RM_OPTIONS);
    throw error;
  }

  let cleaned = false;
  return {
    prisma,
    databaseUrl,
    async cleanup() {
      if (cleaned) return;
      cleaned = true;
      try {
        await prisma.$disconnect();
      } finally {
        fs.rmSync(tempDir, RM_OPTIONS);
      }
    },
  };
}
