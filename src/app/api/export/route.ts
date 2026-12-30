import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/adminAuth';

export async function GET(request: NextRequest) {
  const admin = verifyAdminRequest(request);
  if (admin === 'missing') {
    return NextResponse.json({ error: '管理功能尚未設定' }, { status: 503 });
  }
  if (admin !== 'ok') {
    return NextResponse.json({ error: '未授權' }, { status: 401 });
  }

  return new NextResponse('Use /admin page to export data', {
    headers: {
      'Content-Type': 'application/json',
    },
  });
}
