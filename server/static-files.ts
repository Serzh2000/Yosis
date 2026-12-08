import express, { type NextFunction, type Request, type Response } from 'express';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlib, gzip } from 'node:zlib';

const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Everything Vite writes to `assets/` carries its content hash in the name: `[name]-[8 characters]`. */
const HASHED = /-[A-Za-z0-9_-]{8}$/;
const TEXT = new Map<string, string>([
  ['.js', 'text/javascript; charset=UTF-8'],
  ['.mjs', 'text/javascript; charset=UTF-8'],
  ['.css', 'text/css; charset=UTF-8'],
  ['.json', 'application/json; charset=UTF-8'],
  ['.svg', 'image/svg+xml'],
  ['.html', 'text/html; charset=UTF-8'],
]);
/** Smaller files gain nothing: the headers cost as much as the compression saves. */
const MIN_BYTES = 1024;
const zip = promisify(gzip);
const pack = promisify(brotliCompress);

/** A file whose address changes whenever its content does may be kept for good. */
function immutable(root: string, file: string) {
  const relative = path.relative(root, file);
  if (!relative.startsWith(`assets${path.sep}`)) return false;
  return HASHED.test(relative.slice(0, -path.extname(relative).length));
}

/** What the client takes, the smaller first: brotli saves another 10–15 % over gzip. */
function acceptedEncoding(header: string | undefined) {
  const offers = (header ?? '').split(',').map((item) => {
    const [name, ...parameters] = item.trim().toLowerCase().split(';');
    const quality = parameters.find((parameter) => parameter.trim().startsWith('q='));
    return { name, quality: quality ? Number(quality.trim().slice(2)) : 1 };
  });
  return ['br', 'gzip'].find((name) =>
    offers.some((offer) => offer.name === name && offer.quality > 0),
  );
}

interface Asset {
  file: string;
  type: string;
  bytes: number;
  /** Changes whenever the file does, so that a rebuilt application is compressed again. */
  stamp: string;
}

/** The text asset this request asks for, if it is one that is worth compressing. */
async function assetAt(root: string, request: Request): Promise<Asset | undefined> {
  // A byte range of a text file goes to the plain static server.
  if ((request.method !== 'GET' && request.method !== 'HEAD') || request.headers.range) return;
  let pathname: string;
  try {
    pathname = decodeURIComponent(request.path);
  } catch {
    return;
  }
  // The plain static server's refusals: nothing is compressed here that it would not serve.
  if (pathname.includes('\0') || pathname.split(/[\\/]/).some((part) => part.startsWith('.')))
    return;
  const file = path.resolve(root, `.${path.sep}${pathname}`);
  if (!file.startsWith(root + path.sep)) return;
  const info = await stat(file).catch(() => undefined);
  if (!info?.isFile() || info.size < MIN_BYTES) return;
  const type = immutable(root, file) ? TEXT.get(path.extname(file)) : undefined;
  return type ? { file, type, bytes: info.size, stamp: `${info.mtimeMs}:${info.size}` } : undefined;
}

/** Brotli's best quality takes seconds on a large script; this one takes a fraction of them. */
async function compress(file: string, encoding: string, bytes: number) {
  const source = await readFile(file);
  return encoding === 'br'
    ? pack(source, {
        params: {
          [zlib.BROTLI_PARAM_QUALITY]: 9,
          [zlib.BROTLI_PARAM_SIZE_HINT]: bytes,
        },
      })
    : zip(source);
}

/**
 * The built client. Text assets with a hash in the name are compressed once and remembered, and
 * kept by the browser for good; everything else is asked about on every load, as before.
 */
export function staticFiles(root: string) {
  const plain = express.static(root, {
    setHeaders(response, file) {
      response.setHeader(
        'Cache-Control',
        typeof file === 'string' && immutable(root, file) ? IMMUTABLE : 'no-cache',
      );
    },
  });
  const compressed = new Map<string, { stamp: string; versions: Map<string, Promise<Buffer>> }>();
  async function compressedAsset(asset: Asset, encoding: string) {
    let entry = compressed.get(asset.file);
    if (entry?.stamp !== asset.stamp) {
      entry = { stamp: asset.stamp, versions: new Map() };
      compressed.set(asset.file, entry);
    }
    let version = entry.versions.get(encoding);
    if (!version) {
      version = compress(asset.file, encoding, asset.bytes);
      // A failure is not remembered: the next request tries again.
      version.catch(() => entry.versions.delete(encoding));
      entry.versions.set(encoding, version);
    }
    return version;
  }
  async function serve(request: Request, response: Response) {
    const asset = await assetAt(root, request);
    const encoding = acceptedEncoding(request.headers['accept-encoding']);
    if (!asset || !encoding) return false;
    const body = await compressedAsset(asset, encoding);
    response.setHeader('Content-Type', asset.type);
    response.setHeader('Content-Encoding', encoding);
    response.setHeader('Vary', 'Accept-Encoding');
    response.setHeader('Cache-Control', IMMUTABLE);
    response.setHeader('Content-Length', String(body.length));
    response.end(request.method === 'HEAD' ? undefined : body);
    return true;
  }
  return (request: Request, response: Response, next: NextFunction) => {
    void serve(request, response)
      .then(
        (done) => done || plain(request, response, next),
        () => plain(request, response, next),
      )
      .catch(next);
  };
}
