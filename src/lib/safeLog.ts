/** 只記錄錯誤類型與狀態碼，避免把金鑰、標頭或受試者內容寫進日誌。 */
export function logSafeError(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : 'unknown';
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? String((error as { status?: unknown }).status ?? '')
      : '';
  console.error(scope, name, status);
}
