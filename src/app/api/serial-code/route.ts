import { NextRequest, NextResponse } from 'next/server';
import { readValidSession, unauthorizedSessionResponse } from '@/lib/experimentSession';
import { logSafeError } from '@/lib/safeLog';
import { readSessionRecord, writeSessionRecord } from '@/lib/securityStore';
import {
  allocateNextSerialCode,
  isCloudStorageConfigured,
} from '@/lib/participantStore';

export const dynamic = 'force-dynamic';

/** 發放下一個短流水號（001、002、003…）供後測問卷對帳 */
export async function POST(request: NextRequest) {
  const session = await readValidSession(request);
  if (!session) return unauthorizedSessionResponse();

  if (!isCloudStorageConfigured()) {
    return NextResponse.json(
      { error: '雲端儲存尚未設定', configured: false },
      { status: 503 },
    );
  }

  try {
    const current = await readSessionRecord(session.participantId);
    if (!current) return unauthorizedSessionResponse();
    if (current.serialCode) {
      return NextResponse.json({ ok: true, configured: true, code: current.serialCode });
    }

    const code = await allocateNextSerialCode();
    await writeSessionRecord({ ...current, serialCode: code });
    return NextResponse.json({ ok: true, configured: true, code });
  } catch (error) {
    logSafeError('POST /api/serial-code failed', error);
    return NextResponse.json({ error: '發號失敗', configured: true }, { status: 500 });
  }
}
