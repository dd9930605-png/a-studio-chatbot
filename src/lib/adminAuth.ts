import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';

const BLOCKED_DEFAULT_SECRET = '777';

export function getConfiguredAdminSecret(): string | null {
  const secret = process.env.ADMIN_SECRET?.trim() ?? '';
  if (!secret || secret === BLOCKED_DEFAULT_SECRET || secret.length < 8) {
    return null;
  }
  return secret;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function verifyAdminRequest(request: NextRequest): 'ok' | 'missing' | 'unauthorized' {
  const secret = getConfiguredAdminSecret();
  if (!secret) return 'missing';

  const provided = request.headers.get('x-admin-secret') ?? '';
  const left = digest(provided);
  const right = digest(secret);
  if (provided.length === 0 || !timingSafeEqual(left, right)) {
    return 'unauthorized';
  }
  return 'ok';
}
