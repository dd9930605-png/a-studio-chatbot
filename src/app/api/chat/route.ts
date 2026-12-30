import { NextRequest, NextResponse } from 'next/server';
import OpenAI from 'openai';
import { buildChatSystemPrompt, buildFreeChatSystemPrompt } from '@/lib/botPrompts';
import { ResponseStep, generateFreeChatFallbackReply } from '@/lib/aiResponses';
import { Condition } from '@/lib/conditions';
import { ExperimentChatContext, buildExperimentKnowledgeBlock } from '@/lib/experimentKnowledge';
import {
  CatalogCorrectionRule,
  catalogBlackPantsInventoryReply,
  catalogColorListReply,
  catalogCorrectionReply,
  detectFalseUnavailableCatalogClaim,
  isCatalogBlackPantsInventoryQuestion,
  isCatalogColorInventoryQuestion,
} from '@/lib/catalogBoundaries';
import { ReplySource } from '@/lib/replySource';
import {
  generateAcknowledgment,
  getDeterministicAcknowledgment,
  hasOutfitRelevanceSignal,
  isClearlyOffTopic,
  validateChatInput,
} from '@/lib/aiResponses';
import { getCondition } from '@/lib/conditions';
import { clientIp, readValidSession, unauthorizedSessionResponse } from '@/lib/experimentSession';
import { logSafeError } from '@/lib/safeLog';
import { EXPERIMENT_MODEL, SECURITY_LIMITS } from '@/lib/securityLimits';
import { consumeRateLimit, readSessionRecord, writeSessionRecord } from '@/lib/securityStore';
import { createChatCompletionWithRetry } from '@/lib/openaiRetry';

export const dynamic = 'force-dynamic';

interface ChatRequestBody {
  step: ResponseStep;
  question: string;
  userInput: string;
  conversationHistory?: Array<{ sender: 'user' | 'bot'; message: string }>;
  canRevealFinalRecommendation?: boolean;
  experimentContext?: ExperimentChatContext;
  condition: Pick<
    Condition,
    | 'conditionId'
    | 'botName'
    | 'anthropomorphism'
    | 'proactivity'
    | 'explainability'
    | 'twoSidedMessage'
    | 'tone'
    | 'avatarType'
  >;
}

interface ChatResponseBody {
  relevant: boolean;
  reply: string;
  source: 'openai' | 'fallback';
  /** 受試者實際看到的這則回覆來自哪裡；只供資料紀錄。 */
  replySource: ReplySource;
  /** 庫存更正時：觸發的規則，以及被換掉的原回覆與其來源。 */
  catalogCorrectionRule?: CatalogCorrectionRule;
  replacedReply?: string;
  replacedReplySource?: ReplySource;
}

const FORBIDDEN_CLIENT_FIELDS = ['model', 'systemPrompt', 'messages', 'apiKey', 'OPENAI_API_KEY'];

function resolveExperimentModel(): string | null {
  const configured = (process.env.OPENAI_MODEL || EXPERIMENT_MODEL).trim();
  return configured === EXPERIMENT_MODEL ? EXPERIMENT_MODEL : null;
}

function createExperimentClient(apiKey: string): OpenAI {
  return new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: SECURITY_LIMITS.openAiTimeoutMs,
  });
}

function sanitizeHistory(
  history: Array<{ sender: 'user' | 'bot'; message: string }>,
  limit: number,
): Array<{ sender: 'user' | 'bot'; message: string }> | null {
  if (!Array.isArray(history)) return [];
  const sliced = history.slice(-limit);
  for (const entry of sliced) {
    if (!entry || (entry.sender !== 'user' && entry.sender !== 'bot')) return null;
    if (typeof entry.message !== 'string' || entry.message.length > SECURITY_LIMITS.maxHistoryMessageChars) {
      return null;
    }
  }
  return sliced;
}

async function reserveOpenAiCall(participantId: string): Promise<boolean> {
  const record = await readSessionRecord(participantId);
  if (!record) return false;
  if (record.openAiCallCount >= SECURITY_LIMITS.maxOpenAiCallsPerSession) return false;
  await writeSessionRecord({ ...record, openAiCallCount: record.openAiCallCount + 1 });
  return true;
}

function parseModelJson(content: string): { relevant: boolean; reply: string } | null {
  try {
    const parsed = JSON.parse(content) as { relevant?: boolean; reply?: string };
    if (typeof parsed.reply !== 'string') {
      return null;
    }
    const reply = parsed.reply.trim();
    if (!reply) return null;
    return {
      relevant: typeof parsed.relevant === 'boolean' ? parsed.relevant : true,
      reply,
    };
  } catch {
    return null;
  }
}

function buildGuidedFallbackResponse(
  step: ResponseStep,
  userInput: string,
  condition: ChatRequestBody['condition'],
  replySource: ReplySource,
): ChatResponseBody {
  const validation = validateChatInput(step, userInput, condition as Condition);
  if (!validation.valid) {
    return {
      relevant: false,
      reply: validation.rejectionMessage ?? '請輸入與面試穿搭相關的回答。',
      source: 'fallback',
      replySource,
    };
  }

  return {
    relevant: true,
    reply: generateAcknowledgment(step, userInput, condition as Condition),
    source: 'fallback',
    replySource,
  };
}

async function handleFreeChat(
  trimmedInput: string,
  conversationHistory: Array<{ sender: 'user' | 'bot'; message: string }>,
  condition: ChatRequestBody['condition'],
  canRevealFinalRecommendation: boolean,
  participantId: string,
  experimentContext?: ExperimentChatContext,
): Promise<ChatResponseBody | NextResponse> {
  const experimentKnowledge = experimentContext
    ? buildExperimentKnowledgeBlock(experimentContext, condition)
    : '';

  const withCatalogGuard = (reply: string, replySource: ReplySource): ChatResponseBody => {
    const source = replySource === 'gpt' ? 'openai' : 'fallback';
    const rule = detectFalseUnavailableCatalogClaim(reply, trimmedInput);
    if (!rule) {
      return { relevant: true, reply, source, replySource };
    }
    return {
      relevant: true,
      reply: catalogCorrectionReply(rule, condition.anthropomorphism),
      source,
      replySource: 'catalog_correction',
      catalogCorrectionRule: rule,
      replacedReply: reply,
      replacedReplySource: replySource,
    };
  };

  const backupReply = (replySource: ReplySource): ChatResponseBody =>
    withCatalogGuard(
      generateFreeChatFallbackReply(
        trimmedInput,
        condition as Condition,
        experimentContext,
        conversationHistory,
      ),
      replySource,
    );

  // 僅明確詢問現有／可選／庫存色系時走捷徑；偏好與適配問題交 GPT
  if (isCatalogColorInventoryQuestion(trimmedInput)) {
    return {
      relevant: true,
      reply: catalogColorListReply(condition.anthropomorphism),
      source: 'fallback',
      replySource: 'color_shortcut',
    };
  }

  // 明確詢問有沒有黑色褲子：高低 AN 回相同庫存事實，避免誤稱沒有
  if (isCatalogBlackPantsInventoryQuestion(trimmedInput)) {
    return {
      relevant: true,
      reply: catalogBlackPantsInventoryReply(condition.anthropomorphism),
      source: 'fallback',
      replySource: 'program_fixed',
    };
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return backupReply('missing_api_key');
  }

  const model = resolveExperimentModel();
  if (!model) {
    return NextResponse.json({ error: '實驗模型設定無效' }, { status: 503 });
  }

  try {
    const client = createExperimentClient(apiKey);
    const systemPrompt = buildFreeChatSystemPrompt({
      condition: condition as Condition,
      canRevealFinalRecommendation,
      experimentKnowledge,
    });

    const completion = await createChatCompletionWithRetry(
      client,
      {
        model,
        // 實驗操弄需穩定重現，降低隨機發揮造成的 High/Low bleed。
        temperature: 0.3,
        max_tokens: SECURITY_LIMITS.maxOutputTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          ...conversationHistory.slice(-12).map((entry) => ({
            role: entry.sender === 'bot' ? ('assistant' as const) : ('user' as const),
            content: entry.message,
          })),
          {
            role: 'user',
            content: trimmedInput,
          },
        ],
      },
      () => reserveOpenAiCall(participantId),
    );

    const content = completion.choices[0]?.message?.content ?? '';
    const parsed = parseModelJson(content);

    if (!parsed) {
      return backupReply('parse_error');
    }

    return withCatalogGuard(parsed.reply, 'gpt');
  } catch (error) {
    if (error instanceof Error && error.name === 'OpenAiSessionLimitError') {
      return NextResponse.json({ error: '此實驗工作階段的使用次數已達上限' }, { status: 429 });
    }
    logSafeError('OpenAI free chat API failed', error);
    return backupReply('api_error');
  }
}

export async function POST(request: NextRequest) {
  const session = await readValidSession(request);
  if (!session) return unauthorizedSessionResponse();

  const raw = await request.text();
  if (raw.length > SECURITY_LIMITS.maxChatJsonBytes) {
    return NextResponse.json({ error: '資料過大' }, { status: 413 });
  }

  let body: ChatRequestBody & Record<string, unknown>;

  try {
    body = JSON.parse(raw) as ChatRequestBody & Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: '無效的 JSON 資料' }, { status: 400 });
  }

  if (FORBIDDEN_CLIENT_FIELDS.some((field) => field in body)) {
    return NextResponse.json({ error: '不接受由前端指定模型或提示詞' }, { status: 400 });
  }

  const assigned = getCondition(session.conditionId);
  if (!assigned) {
    return NextResponse.json({ error: '實驗分派無效' }, { status: 403 });
  }

  if (body.experimentContext) {
    body.experimentContext = {
      ...body.experimentContext,
      surpriseMode: session.surpriseMode,
    };
  }

  const { step, question, userInput } = body;
  const condition = assigned;
  const trimmedInput = userInput?.trim() ?? '';
  // 正式聊天流程固定不在對話中揭露最終推薦。
  const canRevealFinalRecommendation = false;
  const historyLimit = step === 'freeChat' ? 12 : 10;
  const conversationHistory = sanitizeHistory(body.conversationHistory ?? [], historyLimit);

  if (!step || !question || !trimmedInput || !body.condition) {
    return NextResponse.json({ error: '缺少必要欄位' }, { status: 400 });
  }

  if (body.condition.conditionId !== assigned.conditionId) {
    return NextResponse.json({ error: '實驗分派與工作階段不符' }, { status: 403 });
  }

  if (trimmedInput.length > SECURITY_LIMITS.maxUserInputChars || !conversationHistory) {
    return NextResponse.json({ error: '輸入內容過長或格式無效' }, { status: 400 });
  }

  const sessionAllowed = await consumeRateLimit(
    `chat-session-${session.participantId}`,
    SECURITY_LIMITS.chatRequestsPerMinutePerSession,
    60_000,
  );
  const ipAllowed = await consumeRateLimit(
    `chat-ip-${clientIp(request)}`,
    SECURITY_LIMITS.chatRequestsPerMinutePerIp,
    60_000,
  );
  if (!sessionAllowed || !ipAllowed) {
    return NextResponse.json({ error: '請求過於頻繁' }, { status: 429 });
  }

  const current = await readSessionRecord(session.participantId);
  if (!current) return unauthorizedSessionResponse();
  if (current.chatRequestCount >= SECURITY_LIMITS.maxChatRequestsPerSession) {
    return NextResponse.json({ error: '此實驗工作階段的使用次數已達上限' }, { status: 429 });
  }
  await writeSessionRecord({ ...current, chatRequestCount: current.chatRequestCount + 1 });

  if (step === 'freeChat') {
    const response = await handleFreeChat(
      trimmedInput,
      conversationHistory,
      condition,
      canRevealFinalRecommendation,
      session.participantId,
      body.experimentContext,
    );
    if (response instanceof NextResponse) return response;
    return NextResponse.json(response satisfies ChatResponseBody);
  }

  if (isClearlyOffTopic(trimmedInput)) {
    const fallback = buildGuidedFallbackResponse(step, trimmedInput, condition, 'program_fixed');
    return NextResponse.json(fallback satisfies ChatResponseBody);
  }

  const deterministic = getDeterministicAcknowledgment(step, trimmedInput, condition as Condition);
  if (deterministic) {
    return NextResponse.json({
      relevant: true,
      reply: deterministic,
      source: 'fallback',
      replySource: 'program_fixed',
    } satisfies ChatResponseBody);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const fallback = buildGuidedFallbackResponse(step, trimmedInput, condition, 'missing_api_key');
    return NextResponse.json(fallback satisfies ChatResponseBody);
  }

  const model = resolveExperimentModel();
  if (!model) {
    return NextResponse.json({ error: '實驗模型設定無效' }, { status: 503 });
  }

  try {
    const client = createExperimentClient(apiKey);
    const systemPrompt = buildChatSystemPrompt({
      condition: condition as Condition,
      step,
      question,
      canRevealFinalRecommendation,
    });

    const completion = await createChatCompletionWithRetry(
      client,
      {
        model,
        temperature: 0.4,
        max_tokens: SECURITY_LIMITS.maxOutputTokens,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          ...conversationHistory.slice(-10).map((entry) => ({
            role: entry.sender === 'bot' ? ('assistant' as const) : ('user' as const),
            content: entry.message,
          })),
          {
            role: 'user',
            content: `使用者最新輸入：${trimmedInput}`,
          },
        ],
      },
      () => reserveOpenAiCall(session.participantId),
    );

    const content = completion.choices[0]?.message?.content ?? '';
    const parsed = parseModelJson(content);

    if (!parsed) {
      const fallback = buildGuidedFallbackResponse(step, trimmedInput, condition, 'parse_error');
      return NextResponse.json(fallback satisfies ChatResponseBody);
    }

    if (!parsed.relevant && hasOutfitRelevanceSignal(step, trimmedInput)) {
      return NextResponse.json({
        relevant: true,
        reply: generateAcknowledgment(step, trimmedInput, condition as Condition),
        source: 'fallback',
        replySource: 'program_fixed',
      } satisfies ChatResponseBody);
    }

    const deterministicAfterAi = getDeterministicAcknowledgment(
      step,
      trimmedInput,
      condition as Condition,
    );
    if (parsed.relevant && deterministicAfterAi) {
      return NextResponse.json({
        relevant: true,
        reply: deterministicAfterAi,
        source: 'fallback',
        replySource: 'program_fixed',
      } satisfies ChatResponseBody);
    }

    return NextResponse.json({
      relevant: parsed.relevant,
      reply: parsed.reply,
      source: 'openai',
      replySource: 'gpt',
    } satisfies ChatResponseBody);
  } catch (error) {
    if (error instanceof Error && error.name === 'OpenAiSessionLimitError') {
      return NextResponse.json({ error: '此實驗工作階段的使用次數已達上限' }, { status: 429 });
    }
    logSafeError('OpenAI chat API failed', error);
    const fallback = buildGuidedFallbackResponse(step, trimmedInput, condition, 'api_error');
    return NextResponse.json(fallback satisfies ChatResponseBody);
  }
}
