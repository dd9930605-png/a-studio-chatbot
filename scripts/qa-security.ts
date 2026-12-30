import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { getCondition } from '../src/lib/conditions';
import { initializeParticipantData } from '../src/lib/dataRecorder';
import { resetMemoryParticipantStore, saveParticipantToCloud } from '../src/lib/participantStore';
import { resetMemorySecurityStore, readSessionRecord, writeSessionRecord } from '../src/lib/securityStore';
import { SECURITY_LIMITS } from '../src/lib/securityLimits';

process.env.SECURITY_STORE = 'memory';
process.env.SESSION_SECRET = 'qa-session-secret-value';
process.env.ADMIN_SECRET = 'qa-admin-secret';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.BLOB_STORE_ID;
delete process.env.OPENAI_API_KEY;

function cookieFrom(response: Response): string {
  return response.headers.get('set-cookie')?.split(';')[0] ?? '';
}

async function main(): Promise<void> {
  resetMemoryParticipantStore();
  resetMemorySecurityStore();

  const { GET, POST, DELETE } = await import('../src/app/api/participants/route');
  const { POST: startSession } = await import('../src/app/api/session/route');
  const { POST: chat } = await import('../src/app/api/chat/route');
  const { POST: serial } = await import('../src/app/api/serial-code/route');
  const { GET: exportGet } = await import('../src/app/api/export/route');

  const unauthenticatedList = await GET(new NextRequest('http://localhost/api/participants'));
  assert.equal(unauthenticatedList.status, 401);

  const wrongAdmin = await GET(
    new NextRequest('http://localhost/api/participants', {
      headers: { 'x-admin-secret': 'wrong-secret' },
    }),
  );
  assert.equal(wrongAdmin.status, 401);

  const exportDenied = await exportGet(new NextRequest('http://localhost/api/export'));
  assert.equal(exportDenied.status, 401);

  const previousAdmin = process.env.ADMIN_SECRET;
  delete process.env.ADMIN_SECRET;
  const missingAdmin = await GET(
    new NextRequest('http://localhost/api/participants', {
      headers: { 'x-admin-secret': 'qa-admin-secret' },
    }),
  );
  assert.equal(missingAdmin.status, 503);
  process.env.ADMIN_SECRET = '777';
  const defaultAdmin = await DELETE(new NextRequest('http://localhost/api/participants', { method: 'DELETE' }));
  assert.equal(defaultAdmin.status, 503);
  process.env.ADMIN_SECRET = previousAdmin;

  const chatWithoutSession = await chat(
    new NextRequest('http://localhost/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        step: 'freeChat',
        question: 'free_chat',
        userInput: '我喜歡深色',
        condition: getCondition(1),
      }),
    }),
  );
  assert.equal(chatWithoutSession.status, 401);

  const serialWithoutSession = await serial(new NextRequest('http://localhost/api/serial-code', { method: 'POST' }));
  assert.equal(serialWithoutSession.status, 401);

  const started = await startSession(
    new NextRequest('http://localhost/api/session', {
      method: 'POST',
      body: JSON.stringify({ conditionId: 1, surpriseMode: 'no_surprise' }),
    }),
  );
  assert.equal(started.status, 200);
  const startedBody = (await started.json()) as { participantId: string };
  const cookie = cookieFrom(started);
  assert.ok(cookie.startsWith('astudio_experiment_session='));

  const other = await startSession(
    new NextRequest('http://localhost/api/session', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ conditionId: 2, surpriseMode: 'surprise' }),
    }),
  );
  const otherBody = (await other.json()) as { participantId: string };
  const otherCookie = cookieFrom(other);

  const own = initializeParticipantData(startedBody.participantId, 1, 'no_surprise', {
    explainability: 'high',
    twoSidedMessage: 'high',
    anthropomorphism: 'high',
    proactivity: 'high',
  });

  const saveOwn = await POST(
    new NextRequest('http://localhost/api/participants', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(own),
    }),
  );
  assert.equal(saveOwn.status, 200);

  const saveOther = await POST(
    new NextRequest('http://localhost/api/participants', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ ...own, participantId: otherBody.participantId }),
    }),
  );
  assert.equal(saveOther.status, 403);

  const legacy = initializeParticipantData('P-20260101000000-LEGACY', 1, 'no_surprise', {
    explainability: 'low',
    twoSidedMessage: 'low',
    anthropomorphism: 'low',
    proactivity: 'low',
  });
  legacy.sessionStartTime = '2026-12-07T00:00:00.000Z';
  await saveParticipantToCloud(legacy);

  const overwriteLegacy = await POST(
    new NextRequest('http://localhost/api/participants', {
      method: 'POST',
      headers: { cookie: otherCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ ...legacy, participantId: otherBody.participantId, conditionId: 2, surpriseMode: 'surprise' }),
    }),
  );
  assert.equal(overwriteLegacy.status, 200);

  const stealLegacy = await POST(
    new NextRequest('http://localhost/api/participants', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(legacy),
    }),
  );
  assert.equal(stealLegacy.status, 403);

  await saveParticipantToCloud({
    ...own,
    sessionStartTime: '2026-01-01T00:00:00.000Z',
    chatDurationSec: 99,
  });
  const overwriteOlderSameId = await POST(
    new NextRequest('http://localhost/api/participants', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(own),
    }),
  );
  assert.equal(overwriteOlderSameId.status, 403);

  const adminList = await GET(
    new NextRequest('http://localhost/api/participants', {
      headers: { 'x-admin-secret': 'qa-admin-secret' },
    }),
  );
  assert.equal(adminList.status, 200);
  const adminBody = (await adminList.json()) as {
    participants: Array<{ participantId: string; sessionStartTime: string; chatDurationSec: number }>;
  };
  const legacyAfter = adminBody.participants.find((item) => item.participantId === legacy.participantId);
  assert.equal(legacyAfter?.sessionStartTime, '2026-12-07T00:00:00.000Z');
  const olderSameId = adminBody.participants.find((item) => item.participantId === own.participantId);
  assert.equal(olderSameId?.chatDurationSec, 99);

  const serialOk = await serial(
    new NextRequest('http://localhost/api/serial-code', {
      method: 'POST',
      headers: { cookie },
    }),
  );
  assert.equal(serialOk.status, 200);
  const serialAgain = await serial(
    new NextRequest('http://localhost/api/serial-code', {
      method: 'POST',
      headers: { cookie },
    }),
  );
  const firstCode = ((await serialOk.json()) as { code: string }).code;
  const secondCode = ((await serialAgain.json()) as { code: string }).code;
  assert.equal(firstCode, secondCode);

  let modelCalls = 0;
  let lastRequest: { model?: string; max_tokens?: number; temperature?: number } = {};
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      modelCalls += 1;
      lastRequest = JSON.parse(raw) as typeof lastRequest;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-qa',
          object: 'chat.completion',
          created: 0,
          model: 'gpt-4o-mini',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: JSON.stringify({ relevant: true, reply: '已記錄。' }) },
              finish_reason: 'stop',
            },
          ],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.OPENAI_API_KEY = 'qa-key';
  delete process.env.OPENAI_MODEL;

  try {
    const condition = getCondition(1)!;
    const okChat = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          conversationHistory: [],
          condition,
        }),
      }),
    );
    assert.equal(okChat.status, 200);
    assert.equal(lastRequest.model, 'gpt-4o-mini');
    assert.equal(lastRequest.max_tokens, SECURITY_LIMITS.maxOutputTokens);
    assert.equal(lastRequest.temperature, 0.3);

    const tooLong = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '深'.repeat(SECURITY_LIMITS.maxUserInputChars + 1),
          condition,
        }),
      }),
    );
    assert.equal(tooLong.status, 400);

    const callsBeforeForbidden = modelCalls;
    const forbidden = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          condition,
          model: 'gpt-4o',
        }),
      }),
    );
    assert.equal(forbidden.status, 400);
    assert.equal(modelCalls, callsBeforeForbidden);

    const mismatch = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          condition: getCondition(2),
        }),
      }),
    );
    assert.equal(mismatch.status, 403);

    const record = await readSessionRecord(startedBody.participantId);
    assert.ok(record);
    await writeSessionRecord({
      ...record!,
      chatRequestCount: SECURITY_LIMITS.maxChatRequestsPerSession,
    });
    const capped = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          condition,
        }),
      }),
    );
    assert.equal(capped.status, 429);

    process.env.OPENAI_MODEL = 'gpt-4o';
    await writeSessionRecord({ ...record!, chatRequestCount: 0, openAiCallCount: 0 });
    const badModel = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          condition,
        }),
      }),
    );
    assert.equal(badModel.status, 503);
  } finally {
    server.close();
  }

  console.log('PASS admin read/export require a configured non-default secret');
  console.log('PASS chat, serial code, and participant writes require the owning session');
  console.log('PASS legacy simulated record cannot be overwritten by a participant session');
  console.log('PASS chat rejects long input, client model selection, and session overuse');
  console.log('PASS experiment model stays gpt-4o-mini and max_tokens is enforced');
  console.log('ALL SECURITY QA PASSED');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
