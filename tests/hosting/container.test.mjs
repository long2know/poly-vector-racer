import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { parseEnv } from 'node:util';

const image = process.env.STUNT_CONTAINER_IMAGE;
const docker = args => execFileSync('docker', args, { encoding: 'utf8' }).trim();

test('non-root container can read every published file and serve its WASM boot configuration and locked Outdoor module', {
  skip: !image, timeout: 60000,
}, async () => {
  assert.notEqual(docker(['run', '--rm', '--entrypoint', 'id', image, '-u']), '0');
  const unreadable = docker(['run', '--rm', '--entrypoint', 'find', image,
    '/app', '-type', 'f', '!', '-readable', '-print']);
  assert.ok(!unreadable, `Published files are unreadable by the runtime user:\n${unreadable.split('\n').slice(0, 8).join('\n')}`);
  const homeUrl = '/dashboard?tab=games#recent';
  const id = docker(['run', '--detach', '--read-only', '--tmpfs', '/tmp',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '--publish', '127.0.0.1::8080', '--env', 'BASE_URL=/poly-vector-racer', '--env', `HOME_URL=${homeUrl}`, image]);
  try {
    const binding = docker(['port', id, '8080/tcp']).match(/^127\.0\.0\.1:(\d+)$/);
    assert.ok(binding, 'the test container must bind only a dynamic loopback port');
    const root = `http://127.0.0.1:${binding[1]}`;
    let response;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { response = await fetch(`${root}/healthz`); } catch (error) {
        if (!['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(error.cause?.code)) throw error;
      }
      if (response?.ok) break;
      await sleep(100);
    }
    assert.ok(response?.ok, 'the hardened container must become responsive');
    assert.deepEqual(await response.json(), { status: 'ready', game: 'poly-vector-racer', baseUrl: '/poly-vector-racer' });
    const index = await fetch(`${root}/poly-vector-racer/`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /<title>Poly Vector Racer<\/title>/);
    const config = await fetch(`${root}/poly-vector-racer/runtime-config.json`);
    assert.equal(config.headers.get('cache-control'), 'no-store');
    assert.equal((await config.json()).homeUrl, homeUrl);
    const pin = parseEnv(await readFile('game-engine-outdoor.lock', 'utf8'));
    async function outdoor(name, mime) {
      const path = `/poly-vector-racer/engine/game-engine/${name}`;
      const response = await fetch(root + path, { redirect: 'error' });
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get('content-type'), mime, path);
      assert.equal(response.headers.get('cache-control'), 'no-cache', path);
      return response;
    }
    const metadata = await (await outdoor('outdoor.json', /application\/json/)).json();
    assert.deepEqual(metadata, {
      schemaVersion: 1, engineRevision: pin.revision, entry: 'outdoor.js', entrySha256: pin.module_sha256,
      dependencies: { three: pin.three }, credits: 'CREDITS.txt',
    });
    const module = await (await outdoor(metadata.entry, /javascript/)).arrayBuffer();
    assert.equal(createHash('sha256').update(new Uint8Array(module)).digest('hex'), pin.module_sha256,
      'mounted outdoor.js must match the locked engine build');
    const credits = await (await outdoor(metadata.credits, /text\/plain/)).text();
    assert.match(credits, /CC0 MakeHuman HM08/);
    assert.match(credits, /Copyright \(c\) 2020 Microsoft/);
    assert.match(credits, /three\.js authors/);
    assert.ok(credits.includes(`THREE.JS ${pin.three}`));
    assert.equal((await fetch(`${root}/engine/game-engine/outdoor.js`)).status, 404);
    const bootFiles = docker(['exec', id, 'find', '/app/wwwroot/_framework',
      '-maxdepth', '1', '-type', 'f', '-name', 'dotnet.boot.*'])
      .split('\n').filter(path => /\.(js|json)$/.test(path));
    assert.ok(bootFiles.length > 0, 'inspect the actual SDK-generated boot metadata, not a guessed SDK filename');
    for (const path of bootFiles) {
      const response = await fetch(`${root}/poly-vector-racer/_framework/${basename(path)}`);
      assert.equal(response.status, 200, `Cannot serve ${path}`);
      assert.match(response.headers.get('content-type'), path.endsWith('.js') ? /javascript/ : /application\/json/);
      const expected = execFileSync('docker', ['exec', id, 'cat', path], { encoding: 'utf8' });
      assert.equal(await response.text(), expected, `Served boot metadata differs: ${path}`);
    }
  } finally { docker(['rm', '--force', id]); }
});
