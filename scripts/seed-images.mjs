#!/usr/bin/env node
// Local, resumable card-image downloader. Download-only (upload is a later phase).
//
// YGOProDeck bans the IP for 1 HOUR if you exceed 20 req/s, so the limiter is
// load-bearing: a single global spacing limiter guarantees requests are never
// spaced closer than 1/`RATE` seconds across ALL workers (including retries).
//
// Run:      node scripts/seed-images.mjs
// Tiny test: LIMIT=5 node scripts/seed-images.mjs
// Limiter:  node scripts/seed-images.mjs --selfcheck
//
// Env: OUT_DIR (data/card-images)  CONCURRENCY (4)  RATE (15 req/s)  LIMIT (ids)

import { mkdir, rename, unlink, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';

const OUT_DIR = process.env.OUT_DIR || 'data/card-images';
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY || 4));
const RATE = Math.max(1, Number(process.env.RATE || 15));
const LIMIT = Number(process.env.IDS_LIMIT || process.env.LIMIT || 0) || Infinity;

const API = 'https://db.ygoprodeck.com/api/v7/cardinfo.php?misc=yes';
const IMG = 'https://images.ygoprodeck.com/images';
const UA = 'ygo-draft-seed-images/1.0 (+https://github.com/)';
const REQ_TIMEOUT_MS = 20000;
const MAX_ATTEMPTS = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Spacing limiter: `next` is the earliest wall-clock time the following request
// may start. Jitter only INCREASES spacing, so the effective rate stays <= RATE.
class RateLimiter {
  constructor(rate) {
    this.interval = 1000 / rate;
    this.next = 0;
  }
  async acquire() {
    const now = Date.now();
    const start = Math.max(now, this.next);
    this.next = start + this.interval + Math.random() * this.interval * 0.5;
    if (start > now) await sleep(start - now);
  }
}

const limiter = new RateLimiter(RATE);

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

// Returns { ok:true, buf } | { missing:true } | { ok:false, error }
async function fetchImage(url) {
  let delay = 600;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await limiter.acquire();
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(REQ_TIMEOUT_MS),
        headers: { 'User-Agent': UA },
      });
      if (res.status === 404) return { missing: true };
      if (res.ok) return { ok: true, buf: Buffer.from(await res.arrayBuffer()) };

      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable) return { ok: false, error: `HTTP ${res.status}` };

      const retryAfter = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay;
      if (attempt < MAX_ATTEMPTS) await sleep(wait + Math.random() * 400);
      delay *= 2;
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS) return { ok: false, error: err.message };
      await sleep(delay + Math.random() * 400);
      delay *= 2;
    }
  }
  return { ok: false, error: 'exhausted retries' };
}

async function downloadOne(task) {
  const file = join(OUT_DIR, task.name);
  if (await exists(file)) return { status: 'skipped' };

  const res = await fetchImage(task.url);
  if (res.missing) return { status: 'missing' };
  if (!res.ok) return { status: 'failed', error: res.error };

  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try {
    await writeFile(tmp, res.buf);
    await rename(tmp, file); // atomic: readers never see a partial file
  } catch (err) {
    await unlink(tmp).catch(() => {});
    return { status: 'failed', error: err.message };
  }
  return { status: 'downloaded' };
}

async function collectIds() {
  const res = await fetch(API, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`card dump failed: HTTP ${res.status}`);
  const body = await res.json();
  const ids = new Set();
  for (const card of body.data ?? []) {
    for (const img of card.card_images ?? []) {
      if (img.id) ids.add(img.id);
    }
  }
  return [...ids];
}

// Verify the limiter never exceeds the target rate. Exits 0/1.
async function selfcheck() {
  const n = Math.min(40, Math.ceil(RATE * 2));
  const rl = new RateLimiter(RATE);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) await rl.acquire();
  const elapsed = (Date.now() - t0) / 1000;
  const observed = (n - 1) / elapsed; // n-1 gaps
  const ok = observed <= RATE + 0.01;
  console.log(
    `selfcheck: ${n} acquires in ${elapsed.toFixed(2)}s -> ${observed.toFixed(2)} req/s (target ${RATE}) ${ok ? 'PASS' : 'FAIL'}`,
  );
  process.exit(ok ? 0 : 1);
}

async function main() {
  if (process.argv.includes('--selfcheck')) return selfcheck();

  await mkdir(OUT_DIR, { recursive: true });
  const startedAt = new Date().toISOString();

  let stopping = false;
  const onSignal = () => {
    if (stopping) process.exit(130);
    stopping = true;
    console.log('\nStopping after in-flight requests...');
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  console.log(`Fetching card dump (${API}) ...`);
  let ids = await collectIds();
  const totalIds = ids.length;
  if (LIMIT !== Infinity) ids = ids.slice(0, LIMIT);
  console.log(`Card image ids: ${totalIds} (using ${ids.length}, LIMIT=${LIMIT})`);
  if (stopping) process.exit(130);

  const tasks = ids.flatMap((id) => [
    { name: `${id}.jpg`, url: `${IMG}/cards/${id}.jpg` },
    { name: `${id}_small.jpg`, url: `${IMG}/cards_small/${id}.jpg` },
  ]);

  const stats = { downloaded: 0, skipped: 0, missing: [], failed: [] };
  const missingFiles = [];

  const writeManifest = async (finished) => {
    const manifest = {
      startedAt,
      finishedAt: finished ? new Date().toISOString() : null,
      total: tasks.length,
      downloaded: stats.downloaded,
      skipped: stats.skipped,
      missing: stats.missing.length,
      failed: stats.failed.length,
      missingIds: stats.missing,
      failedIds: stats.failed,
      outDir: OUT_DIR,
      rate: RATE,
      concurrency: CONCURRENCY,
    };
    await writeFile(join(OUT_DIR, '_manifest.json'), JSON.stringify(manifest, null, 2));
  };

  const queue = [...tasks];
  const t0 = Date.now();
  let done = 0;
  const reportProgress = () => {
    const secs = (Date.now() - t0) / 1000;
    const rate = secs > 0.5 ? done / secs : 0;
    const remaining = tasks.length - done;
    const eta = rate > 0 ? remaining / rate : 0;
    console.log(
      `progress ${done}/${tasks.length} | ${rate.toFixed(1)} req/s | ETA ${Math.floor(eta / 60)}m${Math.round(eta % 60)}s | missing ${missingFiles.length} failed ${stats.failed.length}`,
    );
  };

  const worker = async () => {
    while (!stopping) {
      const task = queue.shift();
      if (!task) return;
      const r = await downloadOne(task);
      done++;
      if (r.status === 'downloaded') stats.downloaded++;
      else if (r.status === 'skipped') stats.skipped++;
      else if (r.status === 'missing') {
        missingFiles.push(task.name);
        stats.missing.push(task.name);
      } else {
        stats.failed.push({ file: task.name, error: r.error });
      }
      if (done % 200 === 0) reportProgress();
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  reportProgress();
  await writeManifest(true);
  const secs = (Date.now() - t0) / 1000;
  console.log(
    `Done in ${Math.floor(secs / 60)}m${Math.round(secs % 60)}s. downloaded ${stats.downloaded}, skipped ${stats.skipped}, missing ${stats.missing.length}, failed ${stats.failed.length}`,
  );
  console.log(`Manifest: ${join(OUT_DIR, '_manifest.json')}`);
  if (stopping) process.exit(130);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
