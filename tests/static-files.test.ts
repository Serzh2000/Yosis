import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { staticFiles } from '../server/static-files';

function get(port: number, pathname: string, method = 'GET', headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>(
    (resolve, reject) => {
      const request = http.request(
        { host: '127.0.0.1', port, path: pathname, method, headers },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () =>
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      request.on('error', reject);
      request.end();
    },
  );
}

const script = `console.log("${'x'.repeat(4000)}");`;
const secret = `token="${'s'.repeat(4000)}";`;

async function serve(context: TestContext) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'yosis-static-'));
  const dist = path.join(base, 'dist');
  await mkdir(path.join(dist, 'assets'), { recursive: true });
  await writeFile(path.join(dist, 'assets', 'app-AbC123_-.js'), script);
  await writeFile(path.join(dist, 'assets', 'tiny-D1e2F3g4.css'), 'body{color:red}');
  await writeFile(path.join(dist, 'index.html'), '<p>shell</p>');
  await writeFile(path.join(dist, 'guide.html'), '<p>guide</p>'.repeat(200));
  await writeFile(path.join(base, 'secret.txt'), secret);
  const app = express();
  app.use(staticFiles(dist));
  app.get('/{*path}', (_request, response) => response.send('fallback'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  context.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(base, { recursive: true, force: true });
  });
  return (pathname: string, method = 'GET', headers: Record<string, string> = {}) =>
    get(port, pathname, method, headers);
}

test('a hashed script is compressed and kept by the browser for good', async (context) => {
  const read = await serve(context);
  const gzip = await read('/assets/app-AbC123_-.js', 'GET', {
    'accept-encoding': 'gzip, deflate',
  });
  assert.equal(gzip.status, 200);
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.equal(gzip.headers['content-type'], 'text/javascript; charset=UTF-8');
  assert.equal(gzip.headers.vary, 'Accept-Encoding');
  assert.equal(gzip.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(gunzipSync(gzip.body).toString(), script);
  const brotli = await read('/assets/app-AbC123_-.js', 'GET', {
    'accept-encoding': 'gzip, deflate, br',
  });
  assert.equal(brotli.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(brotli.body).toString(), script);
  // The same file is asked for again in the same encoding: the answer is the stored one.
  const again = await read('/assets/app-AbC123_-.js', 'GET', { 'accept-encoding': 'gzip' });
  assert.deepEqual(again.body, gzip.body);
});

test('a client without a known encoding, and a small file, get the file as it is', async (context) => {
  const read = await serve(context);
  const plain = await read('/assets/app-AbC123_-.js', 'GET', { 'accept-encoding': 'identity' });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body.toString(), script);
  assert.equal(plain.headers['cache-control'], 'public, max-age=31536000, immutable');
  const refused = await read('/assets/app-AbC123_-.js', 'GET', { 'accept-encoding': 'gzip;q=0' });
  assert.equal(refused.headers['content-encoding'], undefined);
  const tiny = await read('/assets/tiny-D1e2F3g4.css', 'GET', { 'accept-encoding': 'gzip' });
  assert.equal(tiny.headers['content-encoding'], undefined);
  assert.equal(tiny.body.toString(), 'body{color:red}');
});

test('the page itself and files without a hash are asked about on every load', async (context) => {
  const read = await serve(context);
  const page = await read('/', 'GET', { 'accept-encoding': 'gzip' });
  assert.equal(page.status, 200);
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.equal(page.headers['content-encoding'], undefined);
  const guide = await read('/guide.html', 'GET', { 'accept-encoding': 'gzip' });
  assert.equal(guide.headers['cache-control'], 'no-cache');
  assert.equal(guide.headers['content-encoding'], undefined);
  assert.equal(guide.body.toString(), '<p>guide</p>'.repeat(200));
});

test('an unknown address goes on to the application, and nothing leaves the folder', async (context) => {
  const read = await serve(context);
  const deep = await read('/learn/lesson-1', 'GET', { 'accept-encoding': 'gzip' });
  assert.equal(deep.status, 200);
  assert.equal(deep.body.toString(), 'fallback');
  for (const pathname of [
    '/assets/..%2F..%2Fsecret.txt',
    '/assets/..%5C..%5Csecret.txt',
    '/%2E%2E/secret.txt',
    '/..%2Fsecret.txt',
  ]) {
    const escaped = await read(pathname, 'GET', { 'accept-encoding': 'gzip' });
    assert.notEqual(escaped.body.toString(), secret, pathname);
    assert.equal(escaped.headers['content-encoding'], undefined, pathname);
  }
  // A step back that stays inside the folder is the static server's own business: plain as before.
  const inside = await read('/assets/..%2Fguide.html', 'GET', { 'accept-encoding': 'gzip' });
  assert.equal(inside.status, 200);
  assert.equal(inside.headers['content-encoding'], undefined);
});

test('a HEAD request for a compressed script carries its headers and no body', async (context) => {
  const read = await serve(context);
  const head = await read('/assets/app-AbC123_-.js', 'HEAD', { 'accept-encoding': 'gzip' });
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-encoding'], 'gzip');
  assert.ok(Number(head.headers['content-length']) > 0);
  assert.equal(head.body.length, 0);
});
