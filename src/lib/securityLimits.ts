/** 正式實驗的伺服器端安全上限。數值需高於正常受試者用量。 */
export const SECURITY_LIMITS = {
  maxUserInputChars: 500,
  maxHistoryMessages: 12,
  maxHistoryMessageChars: 800,
  maxOutputTokens: 800,
  maxChatRequestsPerSession: 60,
  maxOpenAiCallsPerSession: 40,
  chatRequestsPerMinutePerSession: 12,
  chatRequestsPerMinutePerIp: 120,
  sessionCreatesPerHourPerIp: 120,
  sessionTtlMs: 6 * 60 * 60 * 1000,
  maxParticipantJsonBytes: 200_000,
  maxChatJsonBytes: 80_000,
  openAiTimeoutMs: 20_000,
  openAiOverallTimeoutMs: 30_000,
} as const;

export const EXPERIMENT_MODEL = 'gpt-4o-mini';
export const SESSION_COOKIE = 'astudio_experiment_session';
