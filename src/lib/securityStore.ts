import { get, put } from '@vercel/blob';
import { getBlobCommandOptions, isCloudStorageConfigured } from '@/lib/participantStore';

export interface ExperimentSessionRecord {
  participantId: string;
  tokenHash: string;
  conditionId: number;
  surpriseMode: 'surprise' | 'no_surprise';
  createdAt: string;
  expiresAt: string;
  chatRequestCount: number;
  openAiCallCount: number;
  serialCode: string | null;
}

interface RateRecord {
  windowStart: number;
  count: number;
}

const memorySessions = new Map<string, ExperimentSessionRecord>();
const memoryRates = new Map<string, RateRecord>();

function useMemoryStore(): boolean {
  return process.env.SECURITY_STORE === 'memory';
}

function blobOptions() {
  return getBlobCommandOptions();
}

async function streamToText(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

export function isSecurityStoreConfigured(): boolean {
  return useMemoryStore() || isCloudStorageConfigured();
}

function sessionPath(participantId: string): string {
  return `sessions/${participantId}.json`;
}

function ratePath(key: string): string {
  return `ratelimit/${key}.json`;
}

export async function readSessionRecord(
  participantId: string,
): Promise<ExperimentSessionRecord | null> {
  if (useMemoryStore()) {
    return memorySessions.get(participantId) ?? null;
  }
  if (!isCloudStorageConfigured()) return null;

  try {
    const result = await get(sessionPath(participantId), {
      access: 'private',
      useCache: false,
      ...blobOptions(),
    });
    if (!result?.stream) return null;
    return JSON.parse(await streamToText(result.stream)) as ExperimentSessionRecord;
  } catch {
    return null;
  }
}

export async function writeSessionRecord(record: ExperimentSessionRecord): Promise<void> {
  if (useMemoryStore()) {
    memorySessions.set(record.participantId, record);
    return;
  }
  if (!isCloudStorageConfigured()) {
    throw new Error('security store unavailable');
  }
  await put(sessionPath(record.participantId), JSON.stringify(record), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    ...blobOptions(),
  });
}

export async function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  const now = Date.now();
  const current = await readRate(key);
  const active = current && now - current.windowStart < windowMs ? current : { windowStart: now, count: 0 };
  if (active.count >= limit) {
    return false;
  }
  active.count += 1;
  await writeRate(key, active);
  return true;
}

async function readRate(key: string): Promise<RateRecord | null> {
  if (useMemoryStore()) {
    return memoryRates.get(key) ?? null;
  }
  if (!isCloudStorageConfigured()) return null;
  try {
    const result = await get(ratePath(key), {
      access: 'private',
      useCache: false,
      ...blobOptions(),
    });
    if (!result?.stream) return null;
    return JSON.parse(await streamToText(result.stream)) as RateRecord;
  } catch {
    return null;
  }
}

async function writeRate(key: string, record: RateRecord): Promise<void> {
  if (useMemoryStore()) {
    memoryRates.set(key, record);
    return;
  }
  if (!isCloudStorageConfigured()) {
    throw new Error('security store unavailable');
  }
  await put(ratePath(key), JSON.stringify(record), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    ...blobOptions(),
  });
}

export function resetMemorySecurityStore(): void {
  memorySessions.clear();
  memoryRates.clear();
}
