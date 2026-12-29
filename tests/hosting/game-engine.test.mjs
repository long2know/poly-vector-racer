import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, copyFile, cp, lstat, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const files = ['outdoor.js', 'outdoor.json', 'CREDITS.txt'];

test('Outdoor restores the pinned release with only the Racer script and lock', async t => {
  const cwd = resolve('artifacts/hosting', `outdoor-${randomUUID()}`);
  const script = 'scripts/restore-game-engine.sh';
  const lockFile = join(cwd, 'game-engine-outdoor.lock');
  const stage = join(cwd, 'src/StuntRacer.Browser/wwwroot/engine/game-engine');
  await mkdir(join(cwd, 'scripts'), { recursive: true });
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await copyFile(script, join(cwd, script));
  await copyFile('game-engine-outdoor.lock', lockFile);
  const lock = await readFile(lockFile, 'utf8');
  const pin = parseEnv(lock);
  const restore = archive => execFileSync('bash', [script], {
    cwd, stdio: 'pipe', env: { ...process.env, GAME_ENGINE_OUTDOOR_ARCHIVE: archive },
  });
  const override = process.env.GAME_ENGINE_OUTDOOR_ARCHIVE;
  restore(override && resolve(override));
  const metadata = {
    schemaVersion: 1, engineRevision: pin.revision, entry: 'outdoor.js', entrySha256: pin.module_sha256,
    dependencies: { three: pin.three }, credits: 'CREDITS.txt',
  };
  const credits = await readFile(join(stage, 'CREDITS.txt'), 'utf8');
  assert.match(credits, /CC0 MakeHuman HM08/);
  assert.match(credits, /kloofendal_48d_partly_cloudy_puresky/);
  assert.match(credits, /pino\.webp: Jebulon/);
  assert.match(credits, /Lock Nine.*concrete\.webp/);
  assert.match(credits, /Copyright \(c\) 2020 Microsoft/);
  assert.match(credits, /three\.js authors/);
  assert.ok(credits.includes(`THREE.JS ${pin.three}`));
  async function checkStage() {
    assert.ok((await lstat(stage)).isDirectory(), 'staging must not be a symlink');
    assert.deepEqual((await readdir(stage)).sort(), [...files].sort());
    for (const name of files) assert.ok((await lstat(join(stage, name))).isFile(), `${name} must be a regular file`);
    assert.equal(digest(await readFile(join(stage, 'outdoor.js'))), pin.module_sha256);
    assert.deepEqual(JSON.parse(await readFile(join(stage, 'outdoor.json'), 'utf8')), metadata);
    assert.equal(await readFile(join(stage, 'CREDITS.txt'), 'utf8'), credits);
  }
  await checkStage();
  const engine = await import(pathToFileURL(join(stage, 'outdoor.js')));
  assert.equal(engine.engineRevision, pin.revision);
  for (const key of ['createWebGL', 'loadOutdoorAssets', 'applyOutdoorGround', 'nursery'])
    assert.equal(typeof engine[key], 'function', `staged module must export ${key}`);

  // Repack the actual release for offline mutations; only the test copy of the archive pin changes.
  const payload = join(cwd, 'release');
  const archive = join(cwd, 'outdoor.tar.gz');
  await cp(stage, payload, { recursive: true });
  async function pack() {
    execFileSync('tar', ['-czf', archive, ...files], { cwd: payload });
    await writeFile(lockFile, lock.replace(pin.archive_sha256, digest(await readFile(archive))));
  }
  await pack();

  await t.test('repairs stale, unexpected and symlinked cache entries, even with matching bytes', async () => {
    await writeFile(join(stage, 'outdoor.js'), 'stale');
    restore(archive);
    await checkStage();
    await writeFile(join(stage, 'old-chunk.js'), 'unexpected');
    restore(archive);
    await checkStage();
    for (const name of files) {
      await rm(join(stage, name));
      await symlink(join(payload, name), join(stage, name));
      restore(archive);
      await checkStage();
    }
    await rm(stage, { recursive: true });
    await symlink(payload, stage, 'dir');
    restore(archive);
    await checkStage();
  });

  await t.test('rejects bad archive, module or revision without replacing verified staging', async () => {
    async function reject(reason) {
      assert.throws(() => restore(archive), reason);
      await checkStage();
    }
    await appendFile(archive, 'changed');
    await reject(/archive SHA-256 mismatch/);
    await appendFile(join(payload, 'outdoor.js'), 'changed');
    await pack();
    await reject(/outdoor\.js SHA-256 mismatch/);
    await copyFile(join(stage, 'outdoor.js'), join(payload, 'outdoor.js'));
    await writeFile(join(payload, 'outdoor.json'), JSON.stringify({ ...metadata, engineRevision: '0'.repeat(40) }) + '\n');
    await pack();
    await reject(/outdoor\.json does not match the locked revision/);
  });
});
