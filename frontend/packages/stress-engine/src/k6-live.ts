import { open } from 'node:fs/promises';
import type { RunLogCallback } from '@automate-plus/contracts';

const maxBatch = 512 * 1024;
const maxInput = 16 * 1024 * 1024;

export function observeK6Points(path: string, onLog: RunLogCallback): () => Promise<void> {
  let offset = 0;
  let remainder = '';
  let started = performance.now();
  let inFlight: Promise<void> | undefined;
  let stopped = false;

  async function sample(): Promise<void> {
    const file = await open(path, 'r').catch(() => undefined);
    if (!file) return;
    try {
      const bytes = Buffer.allocUnsafe(Math.min(maxBatch, maxInput - offset));
      const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
      if (!bytesRead || stopped) return;
      offset += bytesRead;
      const lines = (remainder + bytes.toString('utf8', 0, bytesRead)).split('\n');
      remainder = lines.pop() ?? '';
      if (remainder.length > 8192) remainder = '';
      let totalRequests = 0;
      let iterations = 0;
      let latencyMs = 0;
      let latencyCount = 0;
      let errors = 0;
      let errorCount = 0;
      let activeVUs: number | undefined;
      for (const line of lines) {
        if (line.length > 8192) continue;
        let point;
        try { point = JSON.parse(line); } catch { continue; }
        const value = point?.data?.value;
        if (point?.type !== 'Point' || typeof value !== 'number' || !Number.isFinite(value)) continue;
        if (point.metric === 'http_reqs') totalRequests += value;
        else if (point.metric === 'iterations') iterations += value;
        else if (point.metric === 'http_req_duration') { latencyMs += value; latencyCount++; }
        else if (point.metric === 'http_req_failed') { errors += value; errorCount++; }
        else if (point.metric === 'vus') activeVUs = value;
      }
      if (!totalRequests && !iterations && !latencyCount && !errorCount && activeVUs === undefined) return;
      const now = performance.now();
      const sampleSeconds = (now - started) / 1000;
      started = now;
      onLog({ timestamp: Date.now(), type: 'metric', message: 'k6 interval sample', data: {
        live: 1,
        sampleSeconds,
        ...(totalRequests ? { totalRequests, actualRps: totalRequests / sampleSeconds } : {}),
        ...(iterations ? { iterations } : {}),
        ...(latencyCount ? { averageLatencyMs: latencyMs / latencyCount } : {}),
        ...(errorCount ? { errorRate: errors / errorCount } : {}),
        ...(activeVUs !== undefined ? { activeVUs } : {}),
      } });
    } finally {
      await file.close();
    }
  }

  const timer = setInterval(() => {
    if (inFlight || offset >= maxInput) return;
    inFlight = sample().catch(() => undefined).finally(() => { inFlight = undefined; });
  }, 1000);
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}
