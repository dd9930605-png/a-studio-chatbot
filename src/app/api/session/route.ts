import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookieHeader,
  clientIp,
  createExperimentSession,
  getSessionSecret,
  readValidSession,
} from '@/lib/experimentSession';
import { consumeRateLimit, isSecurityStoreConfigured } from '@/lib/securityStore';
import { SECURITY_LIMITS } from '@/lib/securityLimits';
import { logSafeError } from '@/lib/safeLog';

export const dynamic = 'force-dynamic';

function assignmentResponse(
  participantId: string,
  conditionId: number,
  surpriseMode: 'surprise' | 'no_surprise',
  resumed: boolean,
) {
  return NextResponse.json({
    ok: true,
    participantId,
    conditionId,
    surpriseMode,
    resumed,
  });
}

export async function GET(request: NextRequest) {
  const existing = await readValidSession(request);
  if (!existing) {
    return NextResponse.json({ error: '需要有效的實驗工作階段' }, { status: 401 });
  }
  return assignmentResponse(
    existing.participantId,
    existing.conditionId,
    existing.surpriseMode,
    true,
  );
}

export async function POST(request: NextRequest) {
  if (!getSessionSecret() || !isSecurityStoreConfigured()) {
    return NextResponse.json({ error: '實驗工作階段尚未設定' }, { status: 503 });
  }

  let body: { resumeParticipantId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: '無效的 JSON 資料' }, { status: 400 });
  }

  const existing = await readValidSession(request);
  const resumeId = typeof body.resumeParticipantId === 'string' ? body.resumeParticipantId : '';
  if (existing && resumeId && existing.participantId === resumeId) {
    return assignmentResponse(
      existing.participantId,
      existing.conditionId,
      existing.surpriseMode,
      true,
    );
  }

  const allowed = await consumeRateLimit(
    `session-ip-${clientIp(request)}`,
    SECURITY_LIMITS.sessionCreatesPerHourPerIp,
    60 * 60 * 1000,
  );
  if (!allowed) {
    return NextResponse.json({ error: '請求過於頻繁' }, { status: 429 });
  }

  try {
    const created = await createExperimentSession();
    const response = assignmentResponse(
      created.record.participantId,
      created.record.conditionId,
      created.record.surpriseMode,
      false,
    );
    response.headers.set('Set-Cookie', created.cookie);
    return response;
  } catch (error) {
    logSafeError('POST /api/session failed', error);
    return NextResponse.json({ error: '無法建立實驗工作階段' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const existing = await readValidSession(request);
  const response = NextResponse.json({ ok: true, ended: Boolean(existing) });
  response.headers.set('Set-Cookie', clearSessionCookieHeader());
  return response;
}
