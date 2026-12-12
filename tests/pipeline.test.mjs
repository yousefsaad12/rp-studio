import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const initScript = path.join(repoRoot, '.agents/skills/assessment-scaffolder/scripts/init-boilerplate.mjs');
const snapshotScript = path.join(repoRoot, '.agents/skills/assessment-scaffolder/scripts/snapshot.mjs');
const graderScript = path.join(repoRoot, '.agents/skills/assessment-grader/scripts/run-grader.mjs');
const resourcesDir = path.join(repoRoot, '.agents/skills/assessment-scaffolder/resources');

const tempDirs = [];

function makeTempScenario(blueprint) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-pipeline-test-'));
  tempDirs.push(dir);
  if (blueprint) {
    fs.writeFileSync(path.join(dir, 'blueprint.json'), JSON.stringify(blueprint, null, 2));
  }
  return dir;
}

function runNode(scriptPath, args = [], cwd = repoRoot) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: process.env,
  });
}

function parseGraderJson(stdout) {
  const idx = stdout.lastIndexOf('\n{');
  assert.notEqual(idx, -1, `Expected JSON output in:\n${stdout}`);
  return JSON.parse(stdout.slice(idx + 1));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

describe('init-boilerplate.mjs', () => {
  it('scaffolds Express + Prisma boilerplate cleanly with complete .gitignore', () => {
    const dir = makeTempScenario({
      slug: 'shop-lite',
      title: 'ShopLite',
      domain: 'ecommerce',
      stack: { framework: 'express', orm: 'prisma', database: 'sqlite', frontend: 'react-vite' },
    });

    const res = runNode(initScript, ['--theme=auto'], dir);
    assert.equal(res.status, 0, res.stderr);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    assert.equal(pkg.dependencies.express, '^4.21.2');
    assert.equal(pkg.scripts['test:grade'].includes('prisma generate'), false);
    assert.equal(pkg.scripts['test:baseline'].includes('prisma generate'), false);
    assert.equal(pkg.scripts.repro.includes('prisma generate'), false);

    assert.equal(fs.existsSync(path.join(dir, 'server/middlewares/errorHandler.js')), true);
    assert.equal(fs.existsSync(path.join(dir, 'server/utils/httpHelpers.js')), false);
    assert.equal(fs.existsSync(path.join(dir, 'tests/helpers/prismaTestContext.mjs')), true);

    const gitignore = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
    assert.match(gitignore, /data\/\*\.sqlite/);
    assert.match(gitignore, /generated\//);
    assert.match(gitignore, /\.grader\/\.attempt\.json/);
  });

  it('scaffolds pure node-http boilerplate with server/utils/httpHelpers.js and no Express', () => {
    const dir = makeTempScenario({
      slug: 'raw-http-demo',
      title: 'Raw HTTP Demo',
      domain: 'devops',
      stack: { framework: 'node-http', orm: 'prisma', database: 'sqlite', frontend: 'react-vite' },
    });

    const res = runNode(initScript, ['--theme=cyber-terminal'], dir);
    assert.equal(res.status, 0, res.stderr);

    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    assert.equal('express' in pkg.dependencies, false);
    assert.equal(fs.existsSync(path.join(dir, 'server/utils/httpHelpers.js')), true);
    assert.equal(fs.existsSync(path.join(dir, 'server/middlewares/errorHandler.js')), false);
  });
});

describe('snapshot.mjs', () => {
  it('tracks tests/ in diff and reset, removes local DBs, and keeps legacy snapshots safe', () => {
    const dir = makeTempScenario({
      slug: 'snap-test',
      title: 'Snap Test',
      stage: 'scaffolded',
      tasks: [{ id: 'task-1', title: 'T1', weight: 100 }],
    });
    fs.mkdirSync(path.join(dir, 'server'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'server/app.js'), 'export const v = 1;\n');
    fs.writeFileSync(path.join(dir, 'tests/repro.mjs'), 'console.log("repro");\n');

    assert.equal(runNode(snapshotScript, ['save'], dir).status, 0);

    // Edit server/app.js and tests/repro.mjs, create local db file
    fs.writeFileSync(path.join(dir, 'server/app.js'), 'export const v = 2;\n');
    fs.writeFileSync(path.join(dir, 'tests/repro.mjs'), 'console.log("edited");\n');
    fs.writeFileSync(path.join(dir, 'data/dev.db'), 'sqlite-bytes');

    const diffRes = runNode(snapshotScript, ['diff', '--stat'], dir);
    assert.equal(diffRes.status, 0);
    assert.match(diffRes.stdout, /server\/app\.js/);
    assert.match(diffRes.stdout, /tests\/repro\.mjs/);

    assert.equal(runNode(snapshotScript, ['reset'], dir).status, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'server/app.js'), 'utf8'), 'export const v = 1;\n');
    assert.equal(fs.readFileSync(path.join(dir, 'tests/repro.mjs'), 'utf8'), 'console.log("repro");\n');
    assert.equal(fs.existsSync(path.join(dir, 'data/dev.db')), false);

    // Simulate legacy snapshot (no .manifest.json and no tests/ dir inside .starter-snapshot)
    fs.rmSync(path.join(dir, '.grader/.starter-snapshot/.manifest.json'));
    fs.rmSync(path.join(dir, '.grader/.starter-snapshot/tests'), { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, 'server/app.js'), 'export const v = 3;\n');

    assert.equal(runNode(snapshotScript, ['reset'], dir).status, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'server/app.js'), 'utf8'), 'export const v = 1;\n');
    assert.equal(fs.existsSync(path.join(dir, 'tests/repro.mjs')), true, 'Legacy reset must not delete tests/');
  });
});

describe('run-grader.mjs integrity and scoring', () => {
  function setupGradedScenario({ taskTestCode, baselineCode } = {}) {
    const blueprint = {
      slug: 'grade-demo',
      title: 'Grade Demo',
      stage: 'scaffolded',
      domain: 'fintech',
      difficulty: 'mid',
      timeboxMinutes: 60,
      stack: { framework: 'express', orm: 'prisma', database: 'sqlite', frontend: 'react-vite' },
      tasks: [{ id: 'task-1', title: 'Core Check', weight: 100 }],
    };
    const dir = makeTempScenario(blueprint);
    fs.mkdirSync(path.join(dir, 'tests/helpers'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.grader'), { recursive: true });

    fs.writeFileSync(
      path.join(dir, 'tests/helpers/prismaTestContext.mjs'),
      'export const helperVersion = 1;\n',
    );
    fs.writeFileSync(
      path.join(dir, 'tests/baseline.test.mjs'),
      baselineCode ||
        `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('base ok', () => assert.equal(1, 1));\n`,
    );
    fs.writeFileSync(
      path.join(dir, '.grader/task-1.test.mjs'),
      taskTestCode ||
        `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('t1', () => assert.equal(2, 2));\ntest('t2', () => assert.equal(3, 3));\n`,
    );

    assert.equal(runNode(snapshotScript, ['seal'], dir).status, 0);
    return dir;
  }

  it('passes cleanly and allows blueprint stage transitions without breaking integrity', () => {
    const dir = setupGradedScenario();

    // Update blueprint stage after sealing (as Stage 3 -> Stage 4 does)
    const bpPath = path.join(dir, 'blueprint.json');
    const bp = JSON.parse(fs.readFileSync(bpPath, 'utf8'));
    bp.stage = 'calibrated';
    fs.writeFileSync(bpPath, JSON.stringify(bp, null, 2));

    const res = runNode(graderScript, ['--json'], dir);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    const json = parseGraderJson(res.stdout);
    assert.equal(json.baselineOk, true);
    assert.equal(json.integrityOk, true);
    assert.equal(json.totalEarned, 100);
  });

  it('detects blueprint task weight tampering, helper tampering, and corrupted .integrity.json (fail-closed)', () => {
    const dir = setupGradedScenario();

    // 1. Tamper with blueprint weight
    const bpPath = path.join(dir, 'blueprint.json');
    const bp = JSON.parse(fs.readFileSync(bpPath, 'utf8'));
    bp.tasks[0].weight = 500;
    fs.writeFileSync(bpPath, JSON.stringify(bp, null, 2));

    let res = runNode(graderScript, ['--json'], dir);
    assert.equal(res.status, 1);
    let json = parseGraderJson(res.stdout);
    assert.equal(json.integrityOk, false);
    assert.ok(json.tamperedFiles.some((f) => f.includes('blueprint.json')));

    // Restore blueprint, tamper with helper file
    bp.tasks[0].weight = 100;
    fs.writeFileSync(bpPath, JSON.stringify(bp, null, 2));
    fs.writeFileSync(path.join(dir, 'tests/helpers/prismaTestContext.mjs'), 'export const helperVersion = 999;\n');

    res = runNode(graderScript, ['--json'], dir);
    assert.equal(res.status, 1);
    json = parseGraderJson(res.stdout);
    assert.equal(json.integrityOk, false);
    assert.ok(json.tamperedFiles.includes('tests/helpers/prismaTestContext.mjs'));

    // 3. Corrupt .integrity.json -> fail-closed
    fs.writeFileSync(path.join(dir, '.grader/.integrity.json'), '{not-valid-json');
    res = runNode(graderScript, ['--json'], dir);
    assert.equal(res.status, 1);
    json = parseGraderJson(res.stdout);
    assert.equal(json.integrityOk, false);
  });

  it('penalizes skipped tests and awards 0 points on teardown crashes', () => {
    const skippedDir = setupGradedScenario({
      taskTestCode: `
        import { test } from 'node:test';
        import assert from 'node:assert/strict';
        test('passes', () => assert.equal(1, 1));
        test('skipped', { skip: true }, () => assert.equal(1, 2));
      `,
    });

    const skippedRes = runNode(graderScript, ['--json'], skippedDir);
    assert.equal(skippedRes.status, 1);
    const skippedJson = parseGraderJson(skippedRes.stdout);
    assert.equal(skippedJson.tasks[0].status, 'PARTIAL');
    assert.equal(skippedJson.totalEarned, 50);

    const crashDir = setupGradedScenario({
      taskTestCode: `
        import { test } from 'node:test';
        import assert from 'node:assert/strict';
        test('passes before exit crash', () => assert.equal(1, 1));
        process.on('beforeExit', () => { process.exitCode = 1; });
      `,
    });

    const crashRes = runNode(graderScript, ['--json'], crashDir);
    assert.equal(crashRes.status, 1);
    const crashJson = parseGraderJson(crashRes.stdout);
    assert.equal(crashJson.tasks[0].status, 'CRASH');
    assert.equal(crashJson.totalEarned, 0);
  });
});

describe('template helpers (clock, errorHandler, httpHelpers)', () => {
  it('keeps createClock instances isolated', async () => {
    const { createClock } = await import(pathToFileURL(path.join(resourcesDir, 'clock.js')).href);
    const c1 = createClock(1000);
    const c2 = createClock(5000);
    c1.advance(250);
    assert.equal(c1.now(), 1250);
    assert.equal(c2.now(), 5000);
  });

  it('handles HttpError, INVALID_JSON, and 500 cleanly in errorHandler', async () => {
    const { HttpError, errorHandler } = await import(
      pathToFileURL(path.join(resourcesDir, 'errorHandler.js')).href
    );
    const mockRes = () => {
      const out = { statusCode: null, body: null };
      return {
        status(code) {
          out.statusCode = code;
          return this;
        },
        json(payload) {
          out.body = payload;
          return out;
        },
      };
    };

    const r1 = errorHandler(new HttpError(409, 'CONFLICT', { id: 7 }), null, mockRes(), null);
    assert.deepEqual(r1, { statusCode: 409, body: { error: 'CONFLICT', id: 7 } });

    const r2 = errorHandler({ type: 'entity.parse.failed' }, null, mockRes(), null);
    assert.deepEqual(r2, { statusCode: 400, body: { error: 'INVALID_JSON' } });

    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    try {
      const r3 = errorHandler(new Error('boom'), null, mockRes(), null);
      assert.deepEqual(r3, { statusCode: 500, body: { error: 'INTERNAL_SERVER_ERROR' } });
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it('reads JSON, rejects invalid JSON (400) and oversized payloads (413) in httpHelpers', async () => {
    const { readJsonBody, sendJson, handleHttpError, HttpError } = await import(
      pathToFileURL(path.join(resourcesDir, 'httpHelpers.js')).href
    );

    const parsed = await readJsonBody(Readable.from(['{"ok":true}']));
    assert.deepEqual(parsed, { ok: true });

    await assert.rejects(() => readJsonBody(Readable.from(['{bad'])), (err) => err instanceof HttpError && err.status === 400);
    await assert.rejects(
      () => readJsonBody(Readable.from(['x'.repeat(64)]), { maxBytes: 16 }),
      (err) => err instanceof HttpError && err.status === 413,
    );

    let captured = null;
    const fakeRes = {
      writableEnded: false,
      writeHead(status, headers) {
        captured = { status, headers, body: '' };
      },
      end(chunk) {
        captured.body = chunk;
        this.writableEnded = true;
      },
    };
    sendJson(fakeRes, 201, { id: 1 }, { 'X-Custom': 'yes' });
    assert.equal(captured.status, 201);
    assert.equal(captured.headers['X-Custom'], 'yes');
    assert.deepEqual(JSON.parse(captured.body), { id: 1 });

    let errCaptured = null;
    const fakeErrRes = {
      writableEnded: false,
      writeHead(status) {
        errCaptured = { status, body: '' };
      },
      end(chunk) {
        errCaptured.body = chunk;
        this.writableEnded = true;
      },
    };
    handleHttpError(new HttpError(403, 'FORBIDDEN'), fakeErrRes);
    assert.equal(errCaptured.status, 403);
    assert.deepEqual(JSON.parse(errCaptured.body), { error: 'FORBIDDEN' });
  });
});
