import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from 'openai';
import { conditions, getCondition } from '../src/lib/conditions';
import { initializeParticipantData } from '../src/lib/dataRecorder';
import { assignExperimentFactors } from '../src/lib/experimentSession';
import {
  createChatCompletionWithRetry,
  isRetryableOpenAiError,
} from '../src/lib/openaiRetry';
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
  const { GET: readSession, POST: startSession } = await import('../src/app/api/session/route');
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
  const startedBody = (await started.json()) as {
    participantId: string;
    conditionId: number;
    surpriseMode: 'surprise' | 'no_surprise';
  };
  const cookie = cookieFrom(started);
  assert.ok(cookie.startsWith('astudio_experiment_session='));
  assert.ok(getCondition(startedBody.conditionId));
  assert.ok(startedBody.surpriseMode === 'surprise' || startedBody.surpriseMode === 'no_surprise');

  const assignedCondition = getCondition(startedBody.conditionId)!;
  const sessionRead = await readSession(
    new NextRequest('http://localhost/api/session', { headers: { cookie } }),
  );
  assert.equal(sessionRead.status, 200);
  const sessionReadBody = (await sessionRead.json()) as typeof startedBody;
  assert.equal(sessionReadBody.conditionId, startedBody.conditionId);
  assert.equal(sessionReadBody.surpriseMode, startedBody.surpriseMode);

  const resumed = await startSession(
    new NextRequest('http://localhost/api/session', {
      method: 'POST',
      headers: { cookie },
      body: JSON.stringify({
        resumeParticipantId: startedBody.participantId,
        conditionId: startedBody.conditionId === 1 ? 2 : 1,
        surpriseMode: startedBody.surpriseMode === 'surprise' ? 'no_surprise' : 'surprise',
      }),
    }),
  );
  const resumedBody = (await resumed.json()) as typeof startedBody & { resumed: boolean };
  assert.equal(resumedBody.resumed, true);
  assert.equal(resumedBody.conditionId, startedBody.conditionId);
  assert.equal(resumedBody.surpriseMode, startedBody.surpriseMode);

  const other = await startSession(
    new NextRequest('http://localhost/api/session', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ conditionId: 2, surpriseMode: 'surprise' }),
    }),
  );
  const otherBody = (await other.json()) as typeof startedBody;
  const otherCookie = cookieFrom(other);
  const otherCondition = getCondition(otherBody.conditionId)!;

  const own = initializeParticipantData(
    startedBody.participantId,
    startedBody.conditionId,
    startedBody.surpriseMode,
    {
      explainability: assignedCondition.explainability,
      twoSidedMessage: assignedCondition.twoSidedMessage,
      anthropomorphism: assignedCondition.anthropomorphism,
      proactivity: assignedCondition.proactivity,
    },
  );

  const mismatchedSave = await POST(
    new NextRequest('http://localhost/api/participants', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...own,
        conditionId: startedBody.conditionId === 1 ? 2 : 1,
        surpriseMode: startedBody.surpriseMode === 'surprise' ? 'no_surprise' : 'surprise',
      }),
    }),
  );
  assert.equal(mismatchedSave.status, 403);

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
      body: JSON.stringify({
        ...legacy,
        participantId: otherBody.participantId,
        conditionId: otherBody.conditionId,
        surpriseMode: otherBody.surpriseMode,
        conditionInfo: {
          explainability: otherCondition.explainability,
          twoSidedMessage: otherCondition.twoSidedMessage,
          anthropomorphism: otherCondition.anthropomorphism,
          proactivity: otherCondition.proactivity,
        },
      }),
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
  let lastRequest: {
    model?: string;
    max_tokens?: number;
    temperature?: number;
    messages?: Array<{ content?: string }>;
  } = {};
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
    const condition = assignedCondition;
    const okChat = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          conversationHistory: [],
          experimentContext: {
            selectedOutfitCategory: 'female',
            allowedOutfits: ['F1', 'F2', 'F3', 'F4', 'F5', 'F6'],
            expectedOutfitBeforeAI: 'F1',
            finalRecommendedOutfit: startedBody.surpriseMode === 'surprise' ? '' : 'F1',
            surpriseMode: startedBody.surpriseMode === 'surprise' ? 'no_surprise' : 'surprise',
          },
          condition,
        }),
      }),
    );
    assert.equal(okChat.status, 200);
    assert.equal(lastRequest.model, 'gpt-4o-mini');
    assert.equal(lastRequest.max_tokens, SECURITY_LIMITS.maxOutputTokens);
    assert.equal(lastRequest.temperature, 0.3);
    const systemPrompt = lastRequest.messages?.[0]?.content ?? '';
    if (startedBody.surpriseMode === 'surprise') {
      assert.match(systemPrompt, /surprise 組聊天策略/);
      assert.doesNotMatch(systemPrompt, /no_surprise 組對話規則/);
    } else {
      assert.match(systemPrompt, /no_surprise 組對話規則/);
      assert.doesNotMatch(systemPrompt, /surprise 組聊天策略/);
    }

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
          condition: getCondition(startedBody.conditionId === 1 ? 2 : 1),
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

  let retryStatus = 500;
  let retryCallsOnServer = 0;
  const retryServer = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      retryCallsOnServer += 1;
      res.writeHead(retryStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'qa retry' } }));
    });
  });
  await new Promise<void>((resolve) => retryServer.listen(0, '127.0.0.1', resolve));
  const retryPort = (retryServer.address() as AddressInfo).port;
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${retryPort}/v1`;
  process.env.OPENAI_API_KEY = 'qa-key';
  delete process.env.OPENAI_MODEL;

  try {
    const retrySession = await startSession(
      new NextRequest('http://localhost/api/session', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.20' },
        body: JSON.stringify({}),
      }),
    );
    const retryBody = (await retrySession.json()) as typeof startedBody;
    const retryCookie = cookieFrom(retrySession);
    const retryCondition = getCondition(retryBody.conditionId)!;
    const originalConsoleError = console.error;
    console.error = () => {};
    const failedChat = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie: retryCookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          conversationHistory: [],
          condition: retryCondition,
        }),
      }),
    ).finally(() => {
      console.error = originalConsoleError;
    });
    assert.equal(failedChat.status, 200);
    const failedBody = (await failedChat.json()) as { replySource: string };
    assert.equal(failedBody.replySource, 'api_error');
    assert.equal(retryCallsOnServer, 2);
    const retryRecord = await readSessionRecord(retryBody.participantId);
    assert.equal(retryRecord?.openAiCallCount, 2);

    retryStatus = 400;
    retryCallsOnServer = 0;
    const noRetrySession = await startSession(
      new NextRequest('http://localhost/api/session', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.21' },
        body: JSON.stringify({}),
      }),
    );
    const noRetryBody = (await noRetrySession.json()) as typeof startedBody;
    const noRetryCookie = cookieFrom(noRetrySession);
    console.error = () => {};
    const badRequestChat = await chat(
      new NextRequest('http://localhost/api/chat', {
        method: 'POST',
        headers: { cookie: noRetryCookie },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: '我喜歡深色',
          conversationHistory: [],
          condition: getCondition(noRetryBody.conditionId),
        }),
      }),
    ).finally(() => {
      console.error = originalConsoleError;
    });
    assert.equal(badRequestChat.status, 200);
    assert.equal(((await badRequestChat.json()) as { replySource: string }).replySource, 'api_error');
    assert.equal(retryCallsOnServer, 1);
  } finally {
    retryServer.close();
  }

  const assignedIds = new Set<number>();
  let surpriseCount = 0;
  const assignmentDraws = 3200;
  for (let i = 0; i < assignmentDraws; i += 1) {
    const assigned = assignExperimentFactors();
    assignedIds.add(assigned.conditionId);
    if (assigned.surpriseMode === 'surprise') surpriseCount += 1;
  }
  assert.equal(assignedIds.size, conditions.length);
  assert.ok(surpriseCount > assignmentDraws * 0.45 && surpriseCount < assignmentDraws * 0.55);

  const clientSpecified = new Set<string>();
  for (let i = 0; i < 48; i += 1) {
    const created = await startSession(
      new NextRequest('http://localhost/api/session', {
        method: 'POST',
        headers: { 'x-forwarded-for': `198.51.100.${(i % 200) + 1}` },
        body: JSON.stringify({ conditionId: 1, surpriseMode: 'no_surprise' }),
      }),
    );
    const body = (await created.json()) as { conditionId: number; surpriseMode: string };
    clientSpecified.add(`${body.conditionId}:${body.surpriseMode}`);
  }
  assert.ok(clientSpecified.size > 1, 'frontend condition fields must not pin assignment');

  assert.equal(isRetryableOpenAiError(new APIConnectionTimeoutError()), false);
  assert.equal(isRetryableOpenAiError(new APIConnectionError({ message: 'socket hang up' })), true);
  assert.equal(isRetryableOpenAiError(new APIError(500, undefined, 'server', undefined)), true);
  assert.equal(isRetryableOpenAiError(new APIError(429, undefined, 'rate', undefined)), false);
  assert.equal(isRetryableOpenAiError(new APIError(400, undefined, 'bad', undefined)), false);

  const fakeCompletion = { id: 'qa', choices: [] } as unknown as OpenAI.Chat.ChatCompletion;
  let timeoutCalls = 0;
  await assert.rejects(
    () =>
      createChatCompletionWithRetry(
        {
          chat: {
            completions: {
              create: async () => {
                timeoutCalls += 1;
                throw new APIConnectionTimeoutError();
              },
            },
          },
        } as unknown as OpenAI,
        { model: 'gpt-4o-mini', messages: [] },
        async () => true,
      ),
    APIConnectionTimeoutError,
  );
  assert.equal(timeoutCalls, 1);

  let retryCalls = 0;
  let reserved = 0;
  const retried = await createChatCompletionWithRetry(
    {
      chat: {
        completions: {
          create: async () => {
            retryCalls += 1;
            if (retryCalls === 1) throw new APIError(503, undefined, 'unavailable', undefined);
            return fakeCompletion;
          },
        },
      },
    } as unknown as OpenAI,
    { model: 'gpt-4o-mini', messages: [] },
    async () => {
      reserved += 1;
      return true;
    },
  );
  assert.equal(retried, fakeCompletion);
  assert.equal(retryCalls, 2);
  assert.equal(reserved, 2);

  let failCalls = 0;
  await assert.rejects(() =>
    createChatCompletionWithRetry(
      {
        chat: {
          completions: {
            create: async () => {
              failCalls += 1;
              throw new APIError(500, undefined, 'fail', undefined);
            },
          },
        },
      } as unknown as OpenAI,
      { model: 'gpt-4o-mini', messages: [] },
      async () => true,
    ),
  );
  assert.equal(failCalls, 2);

  console.log('PASS admin read/export require a configured non-default secret');
  console.log('PASS chat, serial code, and participant writes require the owning session');
  console.log('PASS legacy simulated record cannot be overwritten by a participant session');
  console.log('PASS chat rejects long input, client model selection, and session overuse');
  console.log('PASS experiment model stays gpt-4o-mini and max_tokens is enforced');
  console.log('PASS server assigns condition and surprise mode; client fields cannot choose the group');
  console.log('PASS OpenAI retries once for connection/5xx, skips timeout, and counts each attempt');
  console.log('ALL SECURITY QA PASSED');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
