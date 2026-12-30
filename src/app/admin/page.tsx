'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  deleteFromLocalStorage,
  fetchAllParticipants,
  downloadJSON,
  ParticipantData,
} from '@/lib/dataRecorder';
import {
  downloadParticipantsCSV,
  downloadParticipantsExcel,
} from '@/lib/exportParticipants';
import { getQuestionnaireItemIds } from '@/lib/questionnaire';
import {
  REPLY_SOURCES,
  REPLY_SOURCE_LABELS,
  resolveReplySource,
  summarizeReplySources,
} from '@/lib/replySource';

export default function AdminPage() {
  const [allData, setAllData] = useState<ParticipantData[]>([]);
  const [selectedParticipant, setSelectedParticipant] = useState<ParticipantData | null>(null);
  const [cloudConfigured, setCloudConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [adminSecret, setAdminSecret] = useState('');
  const [adminReady, setAdminReady] = useState(false);
  const [adminMessage, setAdminMessage] = useState('');

  const loadData = useCallback(async (secret: string) => {
    setLoading(true);
    const result = await fetchAllParticipants(secret);
    if (result.unauthorized) {
      setAdminReady(false);
      setAdminMessage('管理者密碼不正確。');
      setAllData([]);
      setLoading(false);
      return;
    }
    if (result.adminConfigured === false) {
      setAdminReady(false);
      setAdminMessage('管理功能尚未設定。請先在伺服器設定 ADMIN_SECRET。');
      setAllData([]);
      setLoading(false);
      return;
    }
    setCloudConfigured(result.configured);
    setAllData(result.participants);
    setAdminReady(true);
    setAdminMessage('');
    setLoading(false);
  }, []);

  useEffect(() => {
    const saved = sessionStorage.getItem('admin_secret_session');
    if (saved) {
      setAdminSecret(saved);
      void loadData(saved);
    }
  }, [loadData]);

  const handleDeleteParticipant = async (participantId: string) => {
    if (
      !window.confirm(
        `確定要刪除受試者 ${participantId} 嗎？\n此操作無法復原，雲端與本機瀏覽器中的該筆資料都會移除。`,
      )
    ) {
      return;
    }

    if (cloudConfigured) {
      const secret = adminSecret;
      if (!secret) {
        alert('已取消刪除。');
        return;
      }

      const headers: HeadersInit = { 'x-admin-secret': secret };
      const response = await fetch(
        `/api/participants?participantId=${encodeURIComponent(participantId)}`,
        { method: 'DELETE', headers },
      );
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as { error?: string } | null;
        alert(result?.error ?? '刪除雲端資料失敗，請確認管理者密碼是否正確。');
        return;
      }
    }

    deleteFromLocalStorage(participantId);
    setAllData((prev) => prev.filter((item) => item.participantId !== participantId));
    setSelectedParticipant((prev) =>
      prev?.participantId === participantId ? null : prev,
    );
    alert(`已刪除 ${participantId}`);
    void loadData(adminSecret);
  };

  const handleClearData = async () => {
    if (!window.confirm('確定要清除所有資料嗎？此操作無法復原。')) return;

    const secret = adminSecret;
    if (!secret) {
      alert('已取消清除。');
      return;
    }

    const headers: HeadersInit = { 'x-admin-secret': secret };
    const response = await fetch('/api/participants', { method: 'DELETE', headers });
    if (!response.ok) {
      alert('清除失敗，請確認管理者密碼是否正確。');
      return;
    }

    localStorage.removeItem('participant_data');
    setAllData([]);
    setSelectedParticipant(null);
    alert('資料已清除');
    void loadData(secret);
  };

  const handleExportCSV = () => downloadParticipantsCSV(allData);
  const handleExportExcel = () => downloadParticipantsExcel(allData);

  const handleAdminLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const secret = adminSecret.trim();
    if (!secret) {
      setAdminMessage('請輸入管理者密碼。');
      return;
    }
    sessionStorage.setItem('admin_secret_session', secret);
    await loadData(secret);
  };

  if (!adminReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100 px-4">
        <form onSubmit={(event) => void handleAdminLogin(event)} className="w-full max-w-md rounded-lg bg-white p-8 shadow-lg">
          <h1 className="mb-4 text-2xl font-bold">研究者後台</h1>
          <p className="mb-4 text-sm text-gray-600">查詢、匯出與刪除資料前，請先輸入管理者密碼。</p>
          <input
            type="password"
            value={adminSecret}
            onChange={(event) => setAdminSecret(event.target.value)}
            className="mb-4 w-full rounded-lg border border-gray-300 px-4 py-2"
            autoComplete="current-password"
          />
          {adminMessage && <p className="mb-4 text-sm text-red-600">{adminMessage}</p>}
          <button type="submit" className="rounded-lg bg-blue-500 px-6 py-2 font-bold text-white hover:bg-blue-600">
            進入後台
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-100 px-4 py-8">
      <div className="mx-auto max-w-7xl">
        <div className="mb-6 rounded-lg bg-white p-8 shadow-lg">
          <h1 className="mb-4 text-4xl font-bold">研究者後台</h1>
          <p className="mb-2 text-gray-600">查看與管理受試者實驗數據</p>
          <p className="mb-6 text-sm text-gray-500">
            {loading
              ? '載入中...'
              : cloudConfigured
                ? `✓ 已連接雲端儲存（共 ${allData.length} 筆，手機與電腦共用）`
                : '⚠ 雲端儲存尚未設定，目前僅顯示本機瀏覽器資料（正式上線請在 Vercel 加入 Blob Storage）'}
          </p>

          <div className="flex flex-wrap gap-4">
            <button
              onClick={() => downloadJSON(adminSecret)}
              className="rounded-lg bg-green-500 px-6 py-2 font-bold text-white hover:bg-green-600"
            >
              匯出 JSON
            </button>
            <button
              onClick={handleExportCSV}
              disabled={allData.length === 0}
              className="rounded-lg bg-emerald-500 px-6 py-2 font-bold text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              匯出 CSV（SPSS）
            </button>
            <button
              onClick={handleExportExcel}
              disabled={allData.length === 0}
              className="rounded-lg bg-teal-500 px-6 py-2 font-bold text-white hover:bg-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              匯出 Excel
            </button>
            <button
              onClick={() => void loadData(adminSecret)}
              className="rounded-lg bg-blue-500 px-6 py-2 font-bold text-white hover:bg-blue-600"
            >
              重新整理
            </button>
            <button
              onClick={handleClearData}
              className="rounded-lg bg-red-500 px-6 py-2 font-bold text-white hover:bg-red-600"
            >
              清除所有數據
            </button>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-5">
          <div className="rounded-lg bg-white p-6 text-center shadow">
            <div className="text-3xl font-bold text-blue-600">{allData.length}</div>
            <div className="text-sm text-gray-600">受試者總數</div>
          </div>
          <div className="rounded-lg bg-white p-6 text-center shadow">
            <div className="text-3xl font-bold text-purple-600">
              {allData.filter((d) => d.surpriseMode === 'surprise').length}
            </div>
            <div className="text-sm text-gray-600">驚喜組</div>
          </div>
          <div className="rounded-lg bg-white p-6 text-center shadow">
            <div className="text-3xl font-bold text-green-600">
              {allData.filter((d) => d.questionnaireCompletedAt).length}
            </div>
            <div className="text-sm text-gray-600">已完成問卷</div>
          </div>
          <div className="rounded-lg bg-white p-6 text-center shadow">
            <div className="text-3xl font-bold text-orange-600">
              {allData.filter((d) => d.expectationMismatch === 0).length}
            </div>
            <div className="text-sm text-gray-600">偏好吻合推薦</div>
          </div>
          <div className="rounded-lg bg-white p-6 text-center shadow">
            <div className="text-3xl font-bold text-rose-600">
              {allData.filter((d) => d.expectationMismatch === 1).length}
            </div>
            <div className="text-sm text-gray-600">偏好不吻合推薦</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-6">
          <div className="col-span-1 rounded-lg bg-white p-6 shadow-lg">
            <h2 className="mb-4 text-xl font-bold">受試者列表</h2>
            <div className="max-h-96 space-y-2 overflow-y-auto">
              {allData.length === 0 ? (
                <p className="text-sm text-gray-500">尚無受試者數據</p>
              ) : (
                allData.map((data) => (
                  <button
                    key={data.participantId}
                    onClick={() => setSelectedParticipant(data)}
                    className={`w-full rounded-lg px-4 py-2 text-left transition ${
                      selectedParticipant?.participantId === data.participantId
                        ? 'bg-blue-500 text-white'
                        : 'bg-gray-100 hover:bg-gray-200'
                    }`}
                  >
                    <div className="truncate text-sm font-semibold">{data.participantId}</div>
                    <div className="text-xs opacity-75">
                      條件 {data.conditionId} · {data.surpriseMode}
                      {data.questionnaireCompletedAt ? ' · 已填問卷' : ''}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="col-span-2 rounded-lg bg-white p-6 shadow-lg">
            {selectedParticipant ? (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <h2 className="text-2xl font-bold">{selectedParticipant.participantId}</h2>
                  <button
                    onClick={() => void handleDeleteParticipant(selectedParticipant.participantId)}
                    className="rounded-lg bg-red-500 px-4 py-2 text-sm font-bold text-white hover:bg-red-600"
                  >
                    刪除此筆資料
                  </button>
                </div>

                <Section title="實驗分派">
                  <Grid>
                    <Field label="conditionId" value={String(selectedParticipant.conditionId)} />
                    <Field label="surpriseMode" value={selectedParticipant.surpriseMode} />
                    <Field
                      label="selectedOutfitCategory"
                      value={selectedParticipant.selectedOutfitCategory}
                    />
                    <Field
                      label="expectationMismatch"
                      value={String(selectedParticipant.expectationMismatch ?? '')}
                    />
                  </Grid>
                </Section>

                <Section title="推薦池與選擇">
                  <Field label="allowedOutfits" value={selectedParticipant.allowedOutfits.join(', ')} />
                  <Field label="blockedOutfits" value={selectedParticipant.blockedOutfits.join(', ')} />
                  <Field
                    label="favoriteOutfitId"
                    value={selectedParticipant.favoriteOutfitId || '—'}
                  />
                  <Field
                    label="expectedOutfitBeforeAI"
                    value={selectedParticipant.expectedOutfitBeforeAI}
                  />
                  <Field
                    label="favoritePkWins"
                    value={String(selectedParticipant.favoritePkWins ?? '—')}
                  />
                  <Field
                    label="favoritePkAppearances"
                    value={String(selectedParticipant.favoritePkAppearances ?? '—')}
                  />
                  <Field
                    label="pkConsistencyWithFavorite"
                    value={
                      selectedParticipant.pkConsistencyWithFavorite == null
                        ? '—'
                        : String(selectedParticipant.pkConsistencyWithFavorite)
                    }
                  />
                  <Field
                    label="pkFinalChallengerId"
                    value={selectedParticipant.pkFinalChallengerId || '—'}
                  />
                  <Field
                    label="pkFinalWinnerId"
                    value={selectedParticipant.pkFinalWinnerId || '—'}
                  />
                  <Field
                    label="favoriteRetainedInFinalPK"
                    value={
                      selectedParticipant.favoriteRetainedInFinalPK == null
                        ? '—'
                        : selectedParticipant.favoriteRetainedInFinalPK
                          ? '是'
                          : '否'
                    }
                  />
                  <Field
                    label="pkRounds"
                    value={
                      selectedParticipant.pkRounds?.length
                        ? selectedParticipant.pkRounds
                            .map(
                              (round) =>
                                `R${round.roundNumber ?? round.round}:${round.leftOutfitId}vs${round.rightOutfitId}->${round.winnerOutfitId || round.selectedOutfitId || round.chosenOutfitId}`,
                            )
                            .join(' | ')
                        : '—'
                    }
                  />
                  <Field
                    label="surpriseCandidateOutfits"
                    value={selectedParticipant.surpriseCandidateOutfits.join(', ') || '—'}
                  />
                    <Field
                      label="surprisePreChatOutfit"
                      value={selectedParticipant.surprisePreChatOutfit || '—'}
                    />
                    <Field
                      label="chatPreferenceSummary"
                      value={selectedParticipant.chatPreferenceSummary || '—'}
                    />
                    <Field
                      label="surpriseSelectionMode"
                      value={selectedParticipant.surpriseSelectionMode || '—'}
                    />
                    <Field
                      label="chatPreferenceAdjusted"
                      value={selectedParticipant.chatPreferenceAdjusted ? '是' : '否'}
                    />
                    <Field
                      label="finalRecommendedOutfit"
                      value={selectedParticipant.finalRecommendedOutfit}
                    />
                </Section>

                <Section title="操弄變數">
                  <Grid>
                    <Field
                      label="可解釋性"
                      value={
                        selectedParticipant.conditionInfo.explainability === 'high' ? '高' : '低'
                      }
                    />
                    <Field
                      label="雙面論點"
                      value={
                        selectedParticipant.conditionInfo.twoSidedMessage === 'high' ? '高' : '低'
                      }
                    />
                    <Field
                      label="擬人化"
                      value={
                        selectedParticipant.conditionInfo.anthropomorphism === 'high' ? '高' : '低'
                      }
                    />
                    <Field
                      label="主動性"
                      value={selectedParticipant.conditionInfo.proactivity === 'high' ? '高' : '低'}
                    />
                  </Grid>
                </Section>

                <Section title="AI 對談回答">
                  <Field label="invalidInputCount" value={String(selectedParticipant.invalidInputCount)} />
                  <Field label="風格偏好" value={selectedParticipant.answers.stylePreferenceInput} />
                  <Field label="身形修飾" value={selectedParticipant.answers.bodyShapeInput} />
                  <Field
                    label="網站穿搭喜好"
                    value={selectedParticipant.answers.websitePreferenceInput}
                  />
                  <Field
                    label="韓系服飾經驗"
                    value={selectedParticipant.answers.koreanClothingExperienceInput}
                  />
                  <Field label="平時穿搭風格" value={selectedParticipant.answers.usualStyleInput} />
                </Section>

                <Section title="快速基本需求（三題）">
                  <Grid>
                    <Field
                      label="preferenceFormality"
                      value={selectedParticipant.preferenceFormality || '—'}
                    />
                    <Field
                      label="preferenceImpression"
                      value={selectedParticipant.preferenceImpression || '—'}
                    />
                    <Field label="preferenceColor" value={selectedParticipant.preferenceColor || '—'} />
                    <Field
                      label="quickPreferencesCompletedAt"
                      value={selectedParticipant.quickPreferencesCompletedAt ?? '—'}
                    />
                  </Grid>
                </Section>

                <Section title="Proactivity 需求整理事件">
                  <Grid>
                    <Field
                      label="proSummaryEligibleAt"
                      value={selectedParticipant.proSummaryEligibleAt ?? '—'}
                    />
                    <Field
                      label="proSummaryInitiator"
                      value={selectedParticipant.proSummaryInitiator || '—'}
                    />
                    <Field
                      label="proSummaryOpened"
                      value={selectedParticipant.proSummaryOpened ? '是' : '否'}
                    />
                    <Field
                      label="proSummaryOpenedAt"
                      value={selectedParticipant.proSummaryOpenedAt ?? '—'}
                    />
                    <Field
                      label="proSummaryOpenCount"
                      value={String(selectedParticipant.proSummaryOpenCount ?? 0)}
                    />
                    <Field
                      label="proSummaryTriggeredOnce"
                      value={selectedParticipant.proSummaryTriggeredOnce ? '是' : '否'}
                    />
                  </Grid>
                  <Field
                    label="proSummaryContent"
                    value={selectedParticipant.proSummaryContent || '—'}
                  />
                </Section>

                <Section title="直接操弄辨識題">
                  <Grid>
                    <Field
                      label="directCheckExplainability"
                      value={selectedParticipant.directCheckExplainability || '—'}
                    />
                    <Field
                      label="directCheckTwoSided"
                      value={selectedParticipant.directCheckTwoSided || '—'}
                    />
                    <Field
                      label="directCheckAnthropomorphism"
                      value={selectedParticipant.directCheckAnthropomorphism || '—'}
                    />
                    <Field
                      label="directCheckProactivity"
                      value={selectedParticipant.directCheckProactivity || '—'}
                    />
                    <Field
                      label="directCheckEXCorrect"
                      value={
                        selectedParticipant.directCheckEXCorrect == null
                          ? '—'
                          : selectedParticipant.directCheckEXCorrect
                            ? 'true'
                            : 'false'
                      }
                    />
                    <Field
                      label="directCheckTSCorrect"
                      value={
                        selectedParticipant.directCheckTSCorrect == null
                          ? '—'
                          : selectedParticipant.directCheckTSCorrect
                            ? 'true'
                            : 'false'
                      }
                    />
                    <Field
                      label="directCheckANCorrect"
                      value={
                        selectedParticipant.directCheckANCorrect == null
                          ? '—'
                          : selectedParticipant.directCheckANCorrect
                            ? 'true'
                            : 'false'
                      }
                    />
                    <Field
                      label="directCheckPROCorrect"
                      value={
                        selectedParticipant.directCheckPROCorrect == null
                          ? '—'
                          : selectedParticipant.directCheckPROCorrect
                            ? 'true'
                            : 'false'
                      }
                    />
                    <Field
                      label="directCheckCompletedAt"
                      value={selectedParticipant.directCheckCompletedAt ?? '—'}
                    />
                  </Grid>
                </Section>

                <Section title="結果頁內容紀錄（EX／TS）">
                  <Grid>
                    <Field label="positiveAId" value={selectedParticipant.positiveAId || '—'} />
                    <Field label="positiveBId" value={selectedParticipant.positiveBId || '—'} />
                    <Field label="cautionId" value={selectedParticipant.cautionId || '—'} />
                    <Field
                      label="resultLayoutVersion"
                      value={selectedParticipant.resultLayoutVersion || '—'}
                    />
                  </Grid>
                  <Field
                    label="exEvidenceItems"
                    value={
                      selectedParticipant.exEvidenceItems?.length
                        ? selectedParticipant.exEvidenceItems
                            .map((item) => `${item.source}:${item.value}`)
                            .join(' | ')
                        : '—'
                    }
                  />
                  <Field
                    label="exJudgmentPoints"
                    value={selectedParticipant.exJudgmentPoints?.join(' | ') || '—'}
                  />
                </Section>

                <Section title="推薦敘述（單段落語意紀錄）">
                  <p className="text-sm text-gray-800">{selectedParticipant.finalRecommendationText}</p>
                </Section>

                <Section title="歷程追蹤">
                  <Grid>
                    <Field
                      label="surveyPageEnteredAt"
                      value={selectedParticipant.surveyPageEnteredAt ?? '—'}
                    />
                    <Field
                      label="viewedChatLog"
                      value={selectedParticipant.viewedChatLog ? '是' : '否'}
                    />
                    <Field
                      label="viewedChatLogAt"
                      value={selectedParticipant.viewedChatLogAt ?? '—'}
                    />
                    <Field
                      label="viewedChatLogFrom"
                      value={selectedParticipant.viewedChatLogFrom || '—'}
                    />
                    <Field
                      label="chatDurationSec"
                      value={String(selectedParticipant.chatDurationSec)}
                    />
                    <Field
                      label="userMessageCount"
                      value={String(selectedParticipant.userMessageCount ?? 0)}
                    />
                    <Field
                      label="metMinimumChatDuration"
                      value={selectedParticipant.metMinimumChatDuration ? '是' : '否'}
                    />
                    <Field
                      label="metMinimumChatRequirements"
                      value={selectedParticipant.metMinimumChatRequirements ? '是' : '否'}
                    />
                  </Grid>
                </Section>

                <Section title="正式問卷">
                  <Field
                    label="questionnaireCompletedAt"
                    value={selectedParticipant.questionnaireCompletedAt ?? '—'}
                  />
                  <Field label="completionCode" value={selectedParticipant.completionCode ?? '—'} />
                  <div className="mt-3 max-h-64 space-y-1 overflow-y-auto rounded-lg bg-gray-50 p-3 text-xs">
                    {getQuestionnaireItemIds().map((itemId) => (
                      <div key={itemId} className="flex justify-between gap-4 border-b border-gray-200 py-1 last:border-b-0">
                        <span className="text-gray-500">{itemId}</span>
                        <span className="font-medium text-gray-800">
                          {selectedParticipant.questionnaireResponses[itemId] ?? '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </Section>

                <Section title="聊天紀錄">
                  <ReplySourceCounts chatLog={selectedParticipant.chatLog} />
                  <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg bg-gray-50 p-4 text-xs">
                    {selectedParticipant.chatLog.map((msg, idx) => {
                      const replySource = msg.sender === 'bot' ? resolveReplySource(msg) : null;
                      return (
                        <div key={idx} className="border-b pb-2 last:border-b-0">
                          <p className="text-gray-500">
                            [{msg.step}]{' '}
                            {msg.sender === 'user' ? '用戶' : msg.sender === 'system' ? '系統' : 'AI'}
                            {replySource && (
                              <span
                                data-testid="reply-source"
                                className={`ml-2 rounded px-1.5 py-0.5 ${
                                  replySource === 'gpt'
                                    ? 'bg-green-100 text-green-800'
                                    : 'bg-amber-100 text-amber-900'
                                }`}
                              >
                                {REPLY_SOURCE_LABELS[replySource]}
                              </span>
                            )}
                          </p>
                          <p className="font-medium text-gray-800">{msg.message}</p>
                          {msg.replacedReply && (
                            <p className="mt-1 text-gray-500">
                              被換掉的原回覆（{msg.catalogCorrectionRule ?? '—'}，來源：
                              {REPLY_SOURCE_LABELS[msg.replacedReplySource ?? 'unknown']}）：
                              {msg.replacedReply}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Section>
              </div>
            ) : (
              <div className="py-12 text-center text-gray-500">選擇一位受試者以查看詳細資訊</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ReplySourceCounts({ chatLog }: { chatLog: ParticipantData['chatLog'] }) {
  const summary = summarizeReplySources(chatLog);
  return (
    <p data-testid="reply-source-counts" className="text-xs text-gray-600">
      AI 訊息共 {summary.total} 則：
      {REPLY_SOURCES.filter((source) => summary.counts[source] > 0)
        .map((source) => `${REPLY_SOURCE_LABELS[source]} ${summary.counts[source]}`)
        .join('、') || '—'}
      （備援合計 {summary.backup}）
    </p>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b pb-6">
      <h3 className="mb-3 font-bold">{title}</h3>
      <div className="space-y-2 text-sm">{children}</div>
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3">{children}</div>;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-gray-500">{label}</p>
      <p className="font-medium">{value || '—'}</p>
    </div>
  );
}
