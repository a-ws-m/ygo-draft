#!/usr/bin/env node
// Local bulk uploader: pushes already-downloaded card images to Cloudflare R2
// via the S3 API. Passthrough (no transcode). Zero deps: SigV4 is hand-rolled
// on node:crypto.
//
// Run:      node scripts/upload-images.mjs
// Dry run:  node scripts/upload-images.mjs --dry-run   (works without creds)
// Knobs:     OUT_DIR=  CONCURRENCY=  PREFIX=  DRY_RUN=1
//
// Creds (from .env or the environment; never logged):
//   R2_ACCESS_KEY_ID  R2_SECRET_ACCESS_KEY  R2_ENDPOINT  R2_BUCKET(=ygo-draft-images)
//
// Keys are extension-less: {PREFIX}/{id} and {PREFIX}/{id}_small.

import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const SERVICE = 's3';
const REGION = 'auto';
const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');
const REQ_TIMEOUT_MS = 60000;
const MAX_ATTEMPTS = 6;

// ---------- config ----------

function loadEnvFile(file) {
  const env = {};
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return env;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return env;
}

const fileEnv = loadEnvFile(join(process.cwd(), '.env'));
const getEnv = (key) => process.env[key] ?? fileEnv[key];

const OUT_DIR = getEnv('OUT_DIR') || 'data/card-images';
const CONCURRENCY = Math.max(1, Number(getEnv('CONCURRENCY') || 16));
const PREFIX = (getEnv('PREFIX') || 'cards').replace(/^\/+|\/+$/g, '');
const BUCKET = getEnv('R2_BUCKET') || 'ygo-draft-images';
const ENDPOINT = (getEnv('R2_ENDPOINT') || '').replace(/\/+$/, '');
const ACCESS_KEY = getEnv('R2_ACCESS_KEY_ID') || '';
const SECRET_KEY = getEnv('R2_SECRET_ACCESS_KEY') || '';
const DRY_RUN =
  process.argv.includes('--dry-run') ||
  ['1', 'true', 'yes'].includes(String(getEnv('DRY_RUN') || '').toLowerCase());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- SigV4 ----------

// AWS-style percent-encoding: encodeURIComponent plus the chars it leaves bare.
function awsEncode(str) {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}
const encodePath = (p) => p.split('/').map(awsEncode).join('/');

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

// Percent-encode a query object into a canonical (sorted) query string.
function canonicalQuery(query) {
  return Object.entries(query)
    .map(([k, v]) => [awsEncode(k), awsEncode(String(v))])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

// Pure SigV4 core (header-agnostic). Verified against the official AWS
// sigv4 test-suite vector by --selfcheck.
function sigv4({
  method,
  host,
  canonicalUri,
  queryString,
  headers,
  payloadHash,
  amzDate,
  region,
  service,
  accessKey,
  secretKey,
}) {
  const signed = { host, ...headers };
  for (const k of Object.keys(signed)) signed[k] = String(signed[k]).trim();
  const names = Object.keys(signed).sort();
  const canonicalHeaders = names.map((n) => `${n}:${signed[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    queryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    signature,
    signedHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

// Build a signed request for fetch (host omitted — fetch derives it from url).
function sign({ method, resource, query = {}, headers = {}, body }) {
  const host = new URL(ENDPOINT).host;
  const canonicalUri = '/' + encodePath(resource);
  const queryString = canonicalQuery(query);
  const payloadHash = body ? sha256Hex(body) : EMPTY_SHA256;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');

  const signed = { 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(headers)) signed[k.toLowerCase()] = v;

  const { authorization } = sigv4({
    method,
    host,
    canonicalUri,
    queryString,
    headers: signed,
    payloadHash,
    amzDate,
    region: REGION,
    service: SERVICE,
    accessKey: ACCESS_KEY,
    secretKey: SECRET_KEY,
  });

  const finalHeaders = new Headers();
  for (const [k, v] of Object.entries(signed)) finalHeaders.set(k, String(v).trim());
  finalHeaders.delete('host');
  finalHeaders.set('authorization', authorization);

  const qs = queryString ? `?${queryString}` : '';
  return { url: `${ENDPOINT}${canonicalUri}${qs}`, method, headers: finalHeaders, body };
}

// Validate the SigV4 core against the official AWS test-suite "get-vanilla"
// vector, which needs no credentials or network. Exits 0/1.
function selfcheck() {
  const { signature } = sigv4({
    method: 'GET',
    host: 'example.amazonaws.com',
    canonicalUri: '/',
    queryString: '',
    headers: { 'x-amz-date': '20150830T123600Z' },
    payloadHash: EMPTY_SHA256,
    amzDate: '20150830T123600Z',
    region: 'us-east-1',
    service: 'service',
    accessKey: 'AKIDEXAMPLE',
    secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  });
  const expected = '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31';
  const ok = signature === expected;
  console.log(`selfcheck: SigV4 get-vanilla ${ok ? 'PASS' : 'FAIL'} (${signature})`);
  process.exit(ok ? 0 : 1);
}

async function send(req) {
  const res = await fetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
    signal: AbortSignal.timeout(REQ_TIMEOUT_MS),
  });
  return res;
}

// Retry on 5xx / 429 / network errors with exponential backoff.
async function withRetry(fn, label) {
  let delay = 500;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fn();
      if (res.ok || res.status === 404) return res;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable) throw new Error(`${label}: HTTP ${res.status} ${await res.text()}`);
      if (attempt >= MAX_ATTEMPTS) throw new Error(`${label}: HTTP ${res.status} after retries`);
      await sleep(delay + Math.random() * 250);
      delay *= 2;
    } catch (err) {
      if (/HTTP \d+ /.test(err.message)) throw err; // non-retryable status
      if (attempt >= MAX_ATTEMPTS) throw err;
      await sleep(delay + Math.random() * 250);
      delay *= 2;
    }
  }
  throw new Error(`${label}: exhausted retries`);
}

// ---------- R2 operations ----------

async function listExistingKeys() {
  const keys = new Set();
  let token;
  do {
    const query = { 'list-type': '2', 'max-keys': '1000' };
    if (token) query['continuation-token'] = token;
    const res = await withRetry(
      () => send(sign({ method: 'GET', resource: BUCKET, query })),
      'ListObjectsV2',
    );
    if (!res.ok) throw new Error(`ListObjectsV2 failed: HTTP ${res.status}`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) keys.add(m[1]);
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
      ? (xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)?.[1] ?? null)
      : null;
  } while (token);
  return keys;
}

async function putObject(key, body) {
  const res = await withRetry(
    () =>
      send(
        sign({
          method: 'PUT',
          resource: `${BUCKET}/${key}`,
          headers: {
            'content-type': 'image/jpeg',
            'cache-control': 'public, max-age=31536000, immutable',
          },
          body,
        }),
      ),
    `PUT ${key}`,
  );
  if (!res.ok) throw new Error(`PUT ${key}: HTTP ${res.status} ${await res.text()}`);
}

// ---------- local enumeration ----------

// filename -> R2 key (extension-less)
function toKey(name) {
  const id = name.replace(/\.jpg$/, '');
  return `${PREFIX}/${id}`;
}

async function enumerateLocal() {
  const entries = await readdir(OUT_DIR);
  const objects = [];
  for (const name of entries) {
    if (!name.endsWith('.jpg')) continue;
    objects.push({ name, path: join(OUT_DIR, name), key: toKey(name) });
  }
  return objects;
}

// ---------- main ----------

async function main() {
  if (process.argv.includes('--selfcheck')) return selfcheck();

  const startedAt = Date.now();
  let stopping = false;
  const onSignal = () => {
    if (stopping) process.exit(130);
    stopping = true;
    console.log('\nStopping after in-flight uploads...');
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const objects = await enumerateLocal();
  console.log(`Local objects: ${objects.length} (OUT_DIR=${OUT_DIR}, PREFIX=${PREFIX})`);
  console.log(`Target bucket: ${BUCKET}, concurrency: ${CONCURRENCY}`);

  const missing = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT'].filter(
    (k) => !getEnv(k),
  );
  const haveCreds = missing.length === 0;

  if (!haveCreds && !DRY_RUN) {
    throw new Error(
      `Missing required .env value(s): ${missing.join(', ')}. ` +
        `Set them in .env (R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ENDPOINT) or use --dry-run.`,
    );
  }

  let existing = new Set();
  let listedRemote = false;
  if (haveCreds) {
    console.log('Listing existing remote keys...');
    existing = await listExistingKeys();
    listedRemote = true;
    console.log(`Remote keys already present: ${existing.size}`);
  } else {
    console.log(`Remote listing skipped (DRY_RUN, missing: ${missing.join(', ')}).`);
  }

  const toUpload = objects.filter((o) => !existing.has(o.key));
  const skippedExisting = objects.length - toUpload.length;

  if (DRY_RUN) {
    const n = toUpload.length;
    console.log('\n-- DRY RUN --');
    console.log(`Total local objects: ${objects.length}`);
    console.log(listedRemote ? `Already in bucket:   ${skippedExisting}` : 'Already in bucket:   unknown (no creds)');
    console.log(`Would upload:        ${n}`);
    console.log(`E.g. ${toUpload.slice(0, 3).map((o) => o.key).join(', ') || '(none)'}`);
    console.log(`Skipping uploads. (DRY_RUN=${DRY_RUN})`);
    return;
  }

  if (!toUpload.length) {
    console.log('Nothing to upload — bucket is up to date.');
    return;
  }

  const stats = { uploaded: 0, skipped: skippedExisting, failed: [] };
  const queue = [...toUpload];
  const t0 = Date.now();

  const report = () => {
    const secs = Math.max(0.001, (Date.now() - t0) / 1000);
    const processed = stats.uploaded + stats.failed.length;
    const rate = processed / secs;
    const remaining = toUpload.length - processed;
    const eta = rate > 0 ? remaining / rate : 0;
    console.log(
      `progress ${processed}/${toUpload.length} | uploaded ${stats.uploaded} | failed ${stats.failed.length} | ${rate.toFixed(1)} obj/s | ETA ${Math.floor(eta / 60)}m${Math.round(eta % 60)}s`,
    );
  };

  let done = 0;
  const worker = async () => {
    while (!stopping) {
      const obj = queue.shift();
      if (!obj) return;
      try {
        const body = await readFile(obj.path);
        await putObject(obj.key, body);
        stats.uploaded++;
      } catch (err) {
        stats.failed.push({ key: obj.key, error: err.message });
      }
      done++;
      if (done % 500 === 0) report();
    }
  };

  console.log(`Uploading ${toUpload.length} objects...`);
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  report();
  const secs = Math.floor((Date.now() - t0) / 1000);
  console.log(
    `Done in ${Math.floor(secs / 60)}m${secs % 60}s. uploaded ${stats.uploaded}, skipped ${stats.skipped}, failed ${stats.failed.length}`,
  );
  if (stats.failed.length) {
    for (const f of stats.failed.slice(0, 20)) console.error(`  failed ${f.key}: ${f.error}`);
  }
  console.log(`Total wall time ${Math.floor((Date.now() - startedAt) / 1000)}s`);
  if (stopping) process.exit(130);
  if (stats.failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
