import { NextRequest, NextResponse } from 'next/server';
import { ParticipantData } from '@/lib/dataRecorder';
import { verifyAdminRequest } from '@/lib/adminAuth';
import { readValidSession, unauthorizedSessionResponse } from '@/lib/experimentSession';
import { logSafeError } from '@/lib/safeLog';
import { SECURITY_LIMITS } from '@/lib/securityLimits';
import { readSessionRecord } from '@/lib/securityStore';
import {
  clearAllParticipantsFromCloud,
  deleteParticipantFromCloud,
  getAllParticipantsFromCloud,
  getParticipantFromCloud,
  isCloudStorageConfigured,
  isValidParticipantId,
  saveParticipantToCloud,
} from '@/lib/participantStore';

export const dynamic = 'force-dynamic';

function adminFailure(status: 'missing' | 'unauthorized') {
  if (status === 'missing') {
    return NextResponse.json({ error: '管理功能尚未設定' }, { status: 503 });
  }
  return NextResponse.json({ error: '未授權' }, { status: 401 });
}

export async function GET(request: NextRequest) {
  const admin = verifyAdminRequest(request);
  if (admin !== 'ok') return adminFailure(admin);

  if (!isCloudStorageConfigured()) {
    return NextResponse.json(
      { configured: false, participants: [] },
      { status: 200 },
    );
  }

  try {
    const participants = await getAllParticipantsFromCloud();
    return NextResponse.json({ configured: true, participants });
  } catch (error) {
    logSafeError('GET /api/participants failed', error);
    return NextResponse.json(
      { configured: false, participants: [], error: '讀取失敗' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await readValidSession(request);
  if (!session) return unauthorizedSessionResponse();

  if (!isCloudStorageConfigured()) {
    return NextResponse.json(
      { error: '雲端儲存尚未設定。請在 Vercel 加入 Blob Storage。' },
      { status: 503 },
    );
  }

  const raw = await request.text();
  if (raw.length > SECURITY_LIMITS.maxParticipantJsonBytes) {
    return NextResponse.json({ error: '資料過大' }, { status: 413 });
  }

  let data: ParticipantData;
  try {
    data = JSON.parse(raw) as ParticipantData;
  } catch {
    return NextResponse.json({ error: '無效的 JSON 資料' }, { status: 400 });
  }

  if (!data.participantId || !isValidParticipantId(data.participantId)) {
    return NextResponse.json({ error: '缺少有效的 participantId' }, { status: 400 });
  }

  if (data.participantId !== session.participantId) {
    return NextResponse.json({ error: '只能寫入自己的實驗紀錄' }, { status: 403 });
  }

  if (data.conditionId !== session.conditionId || data.surpriseMode !== session.surpriseMode) {
    return NextResponse.json({ error: '實驗分派與工作階段不符' }, { status: 403 });
  }

  const sessionRecord = await readSessionRecord(session.participantId);
  if (!sessionRecord) {
    return unauthorizedSessionResponse();
  }

  try {
    const existing = await getParticipantFromCloud(data.participantId);
    if (existing) {
      const existingStart = Date.parse(existing.sessionStartTime || '');
      const sessionStart = Date.parse(session.createdAt);
      if (
        existing.participantId !== session.participantId ||
        (Number.isFinite(existingStart) && existingStart + 60_000 < sessionStart)
      ) {
        return NextResponse.json({ error: '不能覆寫其他實驗紀錄' }, { status: 403 });
      }
    }

    await saveParticipantToCloud(data);
    return NextResponse.json({ ok: true, participantId: data.participantId });
  } catch (error) {
    logSafeError('POST /api/participants failed', error);
    return NextResponse.json({ error: '儲存失敗' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const admin = verifyAdminRequest(request);
  if (admin !== 'ok') return adminFailure(admin);

  const participantId = request.nextUrl.searchParams.get('participantId')?.trim();
  if (participantId) {
    if (!isCloudStorageConfigured()) {
      return NextResponse.json({ error: '雲端儲存尚未設定' }, { status: 503 });
    }

    if (!isValidParticipantId(participantId)) {
      return NextResponse.json({ error: '無效的 participantId' }, { status: 400 });
    }

    const deleted = await deleteParticipantFromCloud(participantId);
    if (!deleted) {
      return NextResponse.json({ error: '找不到該受試者資料' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, participantId });
  }

  if (isCloudStorageConfigured()) {
    await clearAllParticipantsFromCloud();
  }

  return NextResponse.json({ ok: true });
}
