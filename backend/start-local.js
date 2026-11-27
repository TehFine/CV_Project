/**
 * start-local.js
 * Wrapper script: spins up MongoMemoryServer (embedded MongoDB),
 * then starts the NestJS backend with MONGODB_URI pointing to it.
 *
 * Usage: node start-local.js
 */

const { MongoMemoryServer } = require('mongodb-memory-server');
const { spawn, spawnSync } = require('child_process');
const path = require('path');

async function main() {
  console.log('[start-local] Starting MongoMemoryServer...');
  const mongod = await MongoMemoryServer.create({
    instance: {
      port: 27017,
      dbName: 'nexcv',
    },
  });

  const uri = mongod.getUri('nexcv');
  console.log(`[start-local] MongoDB in-memory ready at: ${uri}`);

  // Set env vars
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
    }
  );
  if (seedResult.status === 0) {
    console.log('[start-local] ✅ Demo data seeded successfully');
  } else {
    console.warn('[start-local] ⚠️  Seed warning (may already exist):', seedResult.stderr?.toString()?.slice(-200));
  }

  // Start NestJS backend via npm run start
  // Uses the local @nestjs/cli through npm scripts which resolves node_modules/.bin correctly
  const nest = spawn('npm', ['run', 'start'], {
    stdio: 'inherit',
    env: { ...process.env, MONGODB_URI: uri },
    cwd: __dirname,
    shell: true,
  });

  nest.on('exit', async (code) => {
    console.log(`[start-local] NestJS exited with code ${code}`);
    await mongod.stop();
    process.exit(code ?? 0);
  });

  // Graceful shutdown
  process.on('SIGINT', async () => {
    console.log('\n[start-local] Shutting down...');
    nest.kill('SIGINT');
    await mongod.stop();
    process.exit(0);
  });
  process.on('SIGTERM', async () => {
    nest.kill('SIGTERM');
    await mongod.stop();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('[start-local] Fatal error:', err);
  process.exit(1);
});
