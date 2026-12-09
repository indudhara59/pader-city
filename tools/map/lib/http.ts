import fs from 'node:fs/promises';
import path from 'node:path';

export interface DownloadOptions {
  /** Validate the response body; throw to reject (e.g. a WMS error XML instead of an image). */
  validate?: (body: Buffer, contentType: string) => void;
  init?: RequestInit;
  retries?: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Download `url` into `file` unless it is already cached. Retries with
 * exponential backoff, and writes atomically so an interrupted run never
 * leaves a truncated file behind.
 */
export async function download(url: string, file: string, options: DownloadOptions = {}): Promise<Buffer> {
  try {
    return await fs.readFile(file);
  } catch {
    // not cached yet
  }

  const retries = options.retries ?? 4;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1));
    try {
      const response = await fetch(url, {
        ...options.init,
        headers: { 'User-Agent': 'pader-city-map-pipeline/1.0 (+https://github.com/indudhara59/pader-city)' },
        signal: AbortSignal.timeout(180_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
      const body = Buffer.from(await response.arrayBuffer());
      options.validate?.(body, response.headers.get('content-type') ?? '');
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temp = `${file}.part`;
      await fs.writeFile(temp, body);
      await fs.rename(temp, file);
      return body;
    } catch (error) {
      lastError = error;
      console.warn(`  attempt ${attempt + 1} failed for ${url}: ${String(error)}`);
    }
  }
  throw new Error(`Download failed: ${url}: ${String(lastError)}`);
}

/** Run async tasks with a fixed concurrency limit. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>) {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T, index);
    }
  });
  await Promise.all(workers);
  return results;
}
