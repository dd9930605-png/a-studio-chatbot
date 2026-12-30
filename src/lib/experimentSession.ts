import { createHmac, createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { generateParticipantId } from '@/lib/dataRecorder';
import { conditions } from '@/lib/conditions';
import { isValidParticipantId } from '@/lib/participantStore';
import {
  ExperimentSessionRecord,
  isSecurityStoreConfigured,
  readSessionRecord,
  writeSessionRecord,
} from '@/lib/securityStore';
import { SECURITY_LIMITS, SESSION_COOKIE } from '@/lib/securityLimits';

export function getSessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET?.trim() ?? '';
  return secret.length >= 16 ? secret : null;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function buildSessionCookieValue(
  participantId: string,
  expiresAt: number,
  token: string,
  secret: string,
): string {
  const payload = `${participantId}.${expiresAt}.${token}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function parseSessionCookie(
  raw: string | undefined,
  secret: string,
): { participantId: string; expiresAt: number; token: string } | null {
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const [participantId, expiresRaw, token, signature] = parts;
  const expiresAt = Number(expiresRaw);
  if (!isValidParticipantId(participantId) || !Number.isFinite(expiresAt) || !token) {
    return null;
  }
  const payload = `${participantId}.${expiresRaw}.${token}`;
  if (!safeEqual(signature, sign(payload, secret))) return null;
  if (Date.now() > expiresAt) return null;
  return { participantId, expiresAt, token };
}

export function sessionCookieHeader(value: string, maxAgeSec: number): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export function clearSessionCookieHeader(): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** 與原本前端相同：16 種 AI 版本均勻隨機，兩種預期一致性條件獨立且各半。 */
export function assignExperimentFactors(): {
  conditionId: number;
  surpriseMode: 'surprise' | 'no_surprise';
} {
  const conditionId = conditions[randomInt(conditions.length)]?.conditionId ?? 1;
  const surpriseMode = randomInt(2) === 0 ? 'surprise' : 'no_surprise';
  return { conditionId, surpriseMode };
}

export async function createExperimentSession(forcedAssignment?: {
  conditionId: number;
  surpriseMode: 'surprise' | 'no_surprise';
}): Promise<{ record: ExperimentSessionRecord; cookie: string }> {
  const secret = getSessionSecret();
  if (!secret || !isSecurityStoreConfigured()) {
    throw new Error('session unavailable');
  }

  const assigned =
    forcedAssignment && process.env.SECURITY_STORE === 'memory'
      ? forcedAssignment
      : assignExperimentFactors();

  const participantId = generateParticipantId();
  const token = randomBytes(24).toString('hex');
  const expiresAt = Date.now() + SECURITY_LIMITS.sessionTtlMs;
  const record: ExperimentSessionRecord = {
    participantId,
    tokenHash: hashToken(token),
    conditionId: assigned.conditionId,
    surpriseMode: assigned.surpriseMode,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    chatRequestCount: 0,
    openAiCallCount: 0,
    serialCode: null,
  };
  await writeSessionRecord(record);
  return {
    record,
    cookie: sessionCookieHeader(
      buildSessionCookieValue(participantId, expiresAt, token, secret),
      Math.floor(SECURITY_LIMITS.sessionTtlMs / 1000),
    ),
  };
}

export async function readValidSession(
  request: NextRequest,
): Promise<ExperimentSessionRecord | null> {
  const secret = getSessionSecret();
  if (!secret || !isSecurityStoreConfigured()) return null;

  const parsed = parseSessionCookie(request.cookies.get(SESSION_COOKIE)?.value, secret);
  if (!parsed) return null;

  const record = await readSessionRecord(parsed.participantId);
  if (!record) return null;
  if (record.tokenHash !== hashToken(parsed.token)) return null;
  if (Date.parse(record.expiresAt) < Date.now()) return null;
  return record;
}

export function unauthorizedSessionResponse(): NextResponse {
  return NextResponse.json({ error: '需要有效的實驗工作階段' }, { status: 401 });
}

export function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('x-real-ip') || 'unknown';
}
