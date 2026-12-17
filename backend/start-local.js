/**
 * start-local.js
 * Wrapper script: spins up MongoMemoryServer (embedded MongoDB),
 * then starts the NestJS backend with MONGODB_URI pointing to it.
 *
 * Usage: node start-local.js
 */

const { MongoMemoryServer } = require('mongodb-memory-server');
const { spawn, spawnSync } = require('child_process');
const { MongoClient } = require('mongodb');

async function main() {
  console.log('[start-local] Starting MongoMemoryServer...');
  const mongod = await MongoMemoryServer.create({
    instance: {
      port: Number(process.env.NEXCV_MONGO_PORT || 27017),
      dbName: 'nexcv',
    },
  });

  const uri = mongod.getUri('nexcv');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.db().command({ ping: 1 });
  } finally {
    await client.close();
  }
  console.log('[start-local] MongoDB tạm đã sẵn sàng');
  process.env.SMTP_HOST = '';
  process.env.HOST = '127.0.0.1';
  process.env.JWT_SECRET ||= require('node:crypto')
    .randomBytes(32)
    .toString('hex');
  process.env.MONGODB_URI = uri;

  // Auto-seed demo data
  console.log('[start-local] Seeding demo data...');
  const seedResult = spawnSync(
    'node_modules/.bin/ts-node',
    ['-r', 'tsconfig-paths/register', 'src/seed.ts'],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MONGODB_URI: uri },
      cwd: __dirname,
    },
  );
  if (seedResult.status === 0) {
    console.log('[start-local] ✅ Demo data seeded successfully');
  } else {
    await mongod.stop();
    throw new Error(
      'Seed failed: ' + seedResult.stderr?.toString()?.slice(-500),
    );
  }

  const build = spawnSync('node_modules/.bin/nest', ['build'], {
    cwd: __dirname,
    stdio: 'inherit',
  });
  if (build.status !== 0) {
    await mongod.stop();
    throw new Error('Build failed');
  }
  const nest = spawn(process.execPath, ['dist/main.js'], {
    cwd: __dirname,
    stdio: 'inherit',
    env: process.env,
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => nest.kill(signal));
  }
  nest.once('exit', async (code, signal) => {
    await mongod.stop();
    process.exitCode = signal ? 0 : (code ?? 1);
  });
}

main().catch((err) => {
  console.error('[start-local] Fatal error:', err);
  process.exit(1);
});
