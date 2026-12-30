import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from 'openai';
import { SECURITY_LIMITS } from '@/lib/securityLimits';

export function isRetryableOpenAiError(error: unknown): boolean {
  if (error instanceof APIConnectionTimeoutError) return false;
  if (error instanceof APIConnectionError) return true;
  if (error instanceof APIError && typeof error.status === 'number') {
    return error.status >= 500 && error.status <= 599;
  }
  return false;
}

export async function createChatCompletionWithRetry(
  client: OpenAI,
  body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
  reserveAttempt: () => Promise<boolean>,
): Promise<OpenAI.Chat.ChatCompletion> {
  const started = Date.now();

  const attempt = async () => {
    const remaining = SECURITY_LIMITS.openAiOverallTimeoutMs - (Date.now() - started);
    if (remaining <= 0) {
      throw new Error('openai overall timeout');
    }
    if (!(await reserveAttempt())) {
      const limitError = new Error('openai session limit');
      limitError.name = 'OpenAiSessionLimitError';
      throw limitError;
    }
    return client.chat.completions.create(body, {
      timeout: Math.min(SECURITY_LIMITS.openAiTimeoutMs, remaining),
    });
  };

  try {
    return await attempt();
  } catch (error) {
    if (error instanceof Error && error.name === 'OpenAiSessionLimitError') {
      throw error;
    }
    const remaining = SECURITY_LIMITS.openAiOverallTimeoutMs - (Date.now() - started);
    if (!isRetryableOpenAiError(error) || remaining <= 0) {
      throw error;
    }
    return attempt();
  }
}
