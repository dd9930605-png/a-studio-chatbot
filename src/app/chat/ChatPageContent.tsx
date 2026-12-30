'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BotHeader } from '@/components/BotHeader';
import { ChatInterface } from '@/components/ChatInterface';
import { EmmaPresence } from '@/components/EmmaPresence';
import { OverlayModal } from '@/components/OverlayModal';
import { QuickPreferenceStep } from '@/components/QuickPreferenceStep';
import { RecommendationCard } from '@/components/RecommendationCard';
import {
  ParticipantData,
  clearParticipantDraft,
  endExperimentSession,
  extractUserMessages,
  generateCompletionCode,
  getParticipantDraft,
  saveParticipantData,
  saveParticipantDraft,
  fetchExperimentAssignment,
  applyServerAssignment,
} from '@/lib/dataRecorder';
import { buildSurveyUrl, getCondition } from '@/lib/conditions';
import { getOutfit } from '@/lib/outfits';
import { buildFinalRecommendationText } from '@/lib/surpriseRecommendation';
import {
  extractPreferencesFromParticipant,
  formatPreferencesSummary,
  selectSurpriseOutfitBPlus,
} from '@/lib/chatPreferences';
import { isExternalSurveyMode, resolveExternalSurveyUrl } from '@/lib/surveyMode';
import { QuickPreferences, isQuickPreferencesComplete } from '@/lib/quickPreferences';
import {
  PRO_SUMMARY_AUTO_HELPER,
  applyProSummaryOpen,
  proSummaryGateMessage,
} from '@/lib/needSummary';
import { buildOpeningChatMessage, chatLogHasOpeningMessage } from '@/lib/openingMessage';
import { buildResultContent, buildResultParagraph } from '@/lib/resultContent';

type Step = 'quick' | 'greeting' | 'chat' | 'recommendation';

/** 進聊天室前的短暫停頓；自我介紹改在聊天室第一則訊息。 */
const GREETING_DISPLAY_MS = 1200;
const MIN_CHAT_MS = 3 * 60 * 1000;
const MAX_CHAT_MS = 5 * 60 * 1000;
const MIN_USER_MESSAGES = 3;

export default function ChatPageContent() {
  const router = useRouter();
  const [participantData, setParticipantData] = useState<ParticipantData | null>(null);
  const [condition, setCondition] = useState<ReturnType<typeof getCondition>>(undefined);
  const [currentStep, setCurrentStep] = useState<Step>('quick');
  const [chatStartedAt, setChatStartedAt] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [timingNotice, setTimingNotice] = useState('');
  const [showMaxTimeDialog, setShowMaxTimeDialog] = useState(false);
  const [maxDialogDismissed, setMaxDialogDismissed] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryText, setSummaryText] = useState('');
  const [summaryGateAttempts, setSummaryGateAttempts] = useState(0);
  const summaryGateRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const draft = getParticipantDraft();
    if (!draft || !draft.expectedOutfitBeforeAI) {
      router.push('/pre');
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const assignment = await fetchExperimentAssignment();
        if (cancelled) return;
        if (assignment.participantId !== draft.participantId) {
          router.push('/pre');
          return;
        }
        const cond = getCondition(assignment.conditionId);
        if (!cond) {
          router.push('/');
          return;
        }
        const synced = applyServerAssignment(draft, assignment, {
          explainability: cond.explainability,
          twoSidedMessage: cond.twoSidedMessage,
          anthropomorphism: cond.anthropomorphism,
          proactivity: cond.proactivity,
        });
        saveParticipantDraft(synced);
        setParticipantData(synced);
        setCondition(cond);
        continueChatLoad(synced, cond);
      } catch {
        if (!cancelled) router.push('/pre');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router]);

  const continueChatLoad = (
    draft: ParticipantData,
    cond: NonNullable<ReturnType<typeof getCondition>>,
  ) => {

    if (!isQuickPreferencesComplete(draft)) {
      setCurrentStep('quick');
      return;
    }

    if (draft.chatPageEnteredAt) {
      const withOpening =
        !chatLogHasOpeningMessage(draft.chatLog)
          ? {
              ...draft,
              chatLog: [buildOpeningChatMessage(cond), ...draft.chatLog],
            }
          : draft;
      if (withOpening !== draft) {
        saveParticipantDraft(withOpening);
      }
      setParticipantData(withOpening);
      const startMs = new Date(draft.chatPageEnteredAt).getTime();
      setChatStartedAt(startMs);
      setElapsedMs(Math.max(0, Date.now() - startMs));
      setCurrentStep('chat');
      return;
    }

    setCurrentStep('greeting');
  };

  useEffect(() => {
    if (currentStep !== 'greeting' || !participantData || !condition) return;
    if (!isQuickPreferencesComplete(participantData)) return;
    if (participantData.chatPageEnteredAt) return;

    const timer = window.setTimeout(() => {
      const enteredAt = new Date().toISOString();
      setParticipantData((current) => {
        if (!current) return current;
        const opening = !chatLogHasOpeningMessage(current.chatLog)
          ? buildOpeningChatMessage(condition)
          : null;
        const updated: ParticipantData = {
          ...current,
          chatPageEnteredAt: current.chatPageEnteredAt ?? enteredAt,
          chatLog: opening ? [opening, ...current.chatLog] : current.chatLog,
        };
        saveParticipantDraft(updated);
        return updated;
      });
      setChatStartedAt(Date.now());
      setElapsedMs(0);
      setCurrentStep('chat');
    }, GREETING_DISPLAY_MS);

    return () => window.clearTimeout(timer);
  }, [currentStep, participantData, condition]);

  useEffect(() => {
    if (currentStep !== 'chat' || !chatStartedAt) return;

    const timer = window.setInterval(() => {
      const nextElapsed = Date.now() - chatStartedAt;
      setElapsedMs(nextElapsed);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [currentStep, chatStartedAt]);

  const userMessageCount =
    participantData?.userMessageCount ??
    (participantData ? extractUserMessages(participantData).length : 0);
  const metMinDuration = elapsedMs >= MIN_CHAT_MS;
  const metMinMessages = userMessageCount >= MIN_USER_MESSAGES;
  const canViewRecommendation = metMinDuration && metMinMessages;

  useEffect(() => {
    if (currentStep !== 'chat') return;
    // 僅在時間達上限且訊息數也達標時，強制引導查看推薦
    if (
      elapsedMs >= MAX_CHAT_MS &&
      canViewRecommendation &&
      !showMaxTimeDialog &&
      !maxDialogDismissed
    ) {
      setShowMaxTimeDialog(true);
      setTimingNotice('已達互動上限（5 分鐘），請查看推薦結果。');
    }
  }, [currentStep, elapsedMs, canViewRecommendation, showMaxTimeDialog, maxDialogDismissed]);

  if (!participantData || !condition) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-b-2 border-blue-500" />
          <p className="text-gray-600">準備 AI 穿搭顧問...</p>
        </div>
      </div>
    );
  }

  const handleViewRecommendation = async () => {
    if (!participantData || !condition) return;
    if (!metMinDuration || !metMinMessages) {
      const missing: string[] = [];
      if (!metMinMessages) missing.push(`至少再送出 ${MIN_USER_MESSAGES - userMessageCount} 則訊息`);
      if (!metMinDuration) {
        const remainSec = Math.ceil((MIN_CHAT_MS - elapsedMs) / 1000);
        missing.push(`再互動約 ${remainSec} 秒`);
      }
      setTimingNotice(
        `請至少與 AI 顧問完成 3 次互動，並體驗滿 3 分鐘後查看推薦。（尚缺：${missing.join('；')}）`,
      );
      return;
    }

    if (!participantData.proSummaryOpened) {
      setTimingNotice(proSummaryGateMessage(condition.proactivity));
      setSummaryGateAttempts((count) => count + 1);
      summaryGateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    let activeData = participantData;
    let assignedCondition = condition;
    try {
      const assignment = await fetchExperimentAssignment();
      const serverCondition = getCondition(assignment.conditionId);
      if (!serverCondition || assignment.participantId !== participantData.participantId) {
        setTimingNotice('實驗工作階段無效，請重新整理後再試。');
        return;
      }
      assignedCondition = serverCondition;
      activeData = applyServerAssignment(participantData, assignment, {
        explainability: assignedCondition.explainability,
        twoSidedMessage: assignedCondition.twoSidedMessage,
        anthropomorphism: assignedCondition.anthropomorphism,
        proactivity: assignedCondition.proactivity,
      });
      setCondition(assignedCondition);
    } catch {
      setTimingNotice('實驗工作階段無效，請重新整理後再試。');
      return;
    }

    const exitedAt = new Date().toISOString();
    const durationSec = Math.min(Math.floor(elapsedMs / 1000), Math.floor(MAX_CHAT_MS / 1000));
    const messageCount =
      activeData.userMessageCount || extractUserMessages(activeData).length;

    let nextData: ParticipantData = {
      ...activeData,
      chatPageExitedAt: exitedAt,
      chatDurationSec: durationSec,
      userMessageCount: messageCount,
      metMinimumChatDuration: durationSec >= Math.floor(MIN_CHAT_MS / 1000),
      metMinimumChatRequirements: true,
      clickedViewRecommendation: true,
      viewRecommendationClickedAt: exitedAt,
      sessionEndTime: exitedAt,
    };

    if (activeData.surpriseMode === 'surprise') {
      const preferences = extractPreferencesFromParticipant(activeData);
      const { finalOutfit, selectionMode, chatPreferenceAdjusted } = selectSurpriseOutfitBPlus({
        expectedOutfitBeforeAI: activeData.expectedOutfitBeforeAI,
        candidates: activeData.surpriseCandidateOutfits,
        preferences,
      });

      const conditionForText = getCondition(activeData.conditionId);
      const recommendationText =
        conditionForText
          ? buildFinalRecommendationText({
              condition: conditionForText,
              finalOutfitId: finalOutfit,
              expectedOutfitBeforeAI: activeData.expectedOutfitBeforeAI,
              surpriseMode: 'surprise',
              preferences,
            })
          : '';

      nextData = {
        ...nextData,
        finalRecommendedOutfit: finalOutfit,
        finalRecommendationText: recommendationText,
        expectationMismatch: 1,
        chatPreferenceAdjusted,
        surpriseSelectionMode: selectionMode,
        chatPreferenceSummary: formatPreferencesSummary(preferences),
        finalRecommendationVersion: `${activeData.conditionId}-${finalOutfit}`,
      };
    } else {
      const preferences = extractPreferencesFromParticipant(activeData);
      const conditionForText = getCondition(activeData.conditionId);
      const recommendationText =
        conditionForText
          ? buildFinalRecommendationText({
              condition: conditionForText,
              finalOutfitId: activeData.expectedOutfitBeforeAI,
              expectedOutfitBeforeAI: activeData.expectedOutfitBeforeAI,
              surpriseMode: 'no_surprise',
              preferences,
            })
          : activeData.finalRecommendationText;

      nextData = {
        ...nextData,
        finalRecommendedOutfit: activeData.expectedOutfitBeforeAI,
        finalRecommendationText: recommendationText,
        expectationMismatch: 0,
        chatPreferenceSummary: formatPreferencesSummary(preferences),
        finalRecommendationVersion: `${activeData.conditionId}-${activeData.expectedOutfitBeforeAI}`,
      };
    }

    const finalOutfit = getOutfit(nextData.finalRecommendedOutfit);
    const resultContent = finalOutfit
      ? buildResultContent({
          outfit: finalOutfit,
          preferenceFormality: activeData.preferenceFormality,
          preferenceImpression: activeData.preferenceImpression,
          preferenceColor: activeData.preferenceColor,
          userMessages: extractUserMessages(activeData),
        })
      : null;
    if (resultContent) {
      nextData = {
        ...nextData,
        finalRecommendationText: buildResultParagraph(
          resultContent,
          assignedCondition.explainability,
          assignedCondition.twoSidedMessage,
        ),
        exEvidenceItems: resultContent.evidenceItems,
        exJudgmentPoints: [resultContent.judgmentPoint1, resultContent.judgmentPoint2],
        positiveAId: resultContent.positiveAId,
        positiveBId: resultContent.positiveBId,
        cautionId: resultContent.cautionId,
        resultLayoutVersion: 'card',
      };
    }

    const saved: ParticipantData = {
      ...nextData,
      completionCode: nextData.completionCode || generateCompletionCode(nextData.participantId),
    };

    setParticipantData(saved);
    saveParticipantDraft(saved);
    void saveParticipantData(saved);
    setCurrentStep('recommendation');
  };

  const handleViewChatLog = () => {
    if (!participantData || participantData.viewedChatLog) return;

    const updated: ParticipantData = {
      ...participantData,
      viewedChatLog: true,
      viewedChatLogAt: new Date().toISOString(),
      viewedChatLogFrom: 'recommendation',
    };
    setParticipantData(updated);
    saveParticipantDraft(updated);
    void saveParticipantData(updated);
  };

  const handleSurveyClick = async () => {
    if (!participantData) return;

    let assignedData = participantData;
    try {
      const assignment = await fetchExperimentAssignment();
      const assignedCondition = getCondition(assignment.conditionId);
      if (!assignedCondition || assignment.participantId !== participantData.participantId) {
        setTimingNotice('實驗工作階段無效，請重新整理後再試。');
        return;
      }
      assignedData = applyServerAssignment(participantData, assignment, {
        explainability: assignedCondition.explainability,
        twoSidedMessage: assignedCondition.twoSidedMessage,
        anthropomorphism: assignedCondition.anthropomorphism,
        proactivity: assignedCondition.proactivity,
      });
    } catch {
      setTimingNotice('實驗工作階段無效，請重新整理後再試。');
      return;
    }

    const completionCode =
      assignedData.completionCode || generateCompletionCode(assignedData.participantId);
    const now = new Date().toISOString();
    const assignedCondition = getCondition(assignedData.conditionId);

    if (isExternalSurveyMode()) {
      const baseUrl = resolveExternalSurveyUrl(
        assignedCondition?.surveyContinueUrl || assignedCondition?.surveyUrl,
      );
      const externalUrl =
        buildSurveyUrl(baseUrl, {
          participantId: assignedData.participantId,
          conditionId: assignedData.conditionId,
          surpriseMode: assignedData.surpriseMode,
          favoriteOutfitId: assignedData.favoriteOutfitId,
          expectedOutfitBeforeAI: assignedData.expectedOutfitBeforeAI,
          finalRecommendedOutfit: assignedData.finalRecommendedOutfit,
          expectationMismatch: assignedData.expectationMismatch,
          selectedOutfitCategory: assignedData.selectedOutfitCategory,
          completionCode,
        }) || baseUrl;

      const readyForSurvey: ParticipantData = {
        ...assignedData,
        clickedSurveyButton: true,
        surveyClickedAt: now,
        surveyRedirectUrl: externalUrl,
        sessionEndTime: now,
        completionCode,
      };
      setParticipantData(readyForSurvey);
      saveParticipantDraft(readyForSurvey);

      // 先存雲端再清本機編號快取，避免同瀏覽器下一筆重用同一個 001
      void (async () => {
        await saveParticipantData(readyForSurvey);
        clearParticipantDraft();
        await endExperimentSession();
        window.location.assign(externalUrl);
      })();
      return;
    }

    const readyForSurvey: ParticipantData = {
      ...assignedData,
      clickedSurveyButton: true,
      surveyClickedAt: now,
      surveyRedirectUrl: '/survey',
      sessionEndTime: now,
      completionCode,
    };
    setParticipantData(readyForSurvey);
    saveParticipantDraft(readyForSurvey);
    void saveParticipantData(readyForSurvey);
    router.push('/survey');
  };

  const displayOutfit = getOutfit(participantData.finalRecommendedOutfit);
  // 訊息數未達標時即使超過 5 分鐘仍可繼續輸入，避免卡死
  const chatLocked = elapsedMs >= MAX_CHAT_MS && metMinMessages;

  const handleQuickComplete = (preferences: QuickPreferences) => {
    const updated: ParticipantData = {
      ...participantData,
      ...preferences,
      quickPreferencesCompletedAt: new Date().toISOString(),
    };
    setParticipantData(updated);
    saveParticipantDraft(updated);
    setCurrentStep('greeting');
  };

  const handleDirectChecksComplete = (next: ParticipantData) => {
    setParticipantData(next);
    saveParticipantDraft(next);
    void saveParticipantData(next);
  };

  const handleOpenSummary = (initiator: 'ai' | 'user', dataOverride?: ParticipantData) => {
    const source = dataOverride ?? participantData;
    const updated = applyProSummaryOpen(source, initiator);
    setParticipantData(updated);
    saveParticipantDraft(updated);
    setSummaryText(updated.proSummaryContent);
    setSummaryOpen(true);
    setSummaryGateAttempts(0);
    setTimingNotice((current) =>
      current === proSummaryGateMessage(condition.proactivity) ? '' : current,
    );
  };

  const missingHints: string[] = [];
  if (!metMinMessages) {
    missingHints.push(`尚需 ${MIN_USER_MESSAGES - userMessageCount} 則互動訊息`);
  }
  if (!metMinDuration) {
    missingHints.push(`尚需約 ${Math.ceil((MIN_CHAT_MS - elapsedMs) / 1000)} 秒`);
  }

  return (
    <div className="min-h-screen px-4 py-8">
      <div className="mx-auto max-w-4xl">
        {currentStep === 'quick' && <QuickPreferenceStep onComplete={handleQuickComplete} />}

        {currentStep === 'greeting' && (
          <div className="space-y-6 py-8">
            {condition.anthropomorphism === 'high' ? (
              <div
                data-testid="emma-greeting"
                className="grid overflow-hidden rounded-2xl border border-rose-100 bg-white shadow-lg lg:grid-cols-[minmax(17rem,36%)_1fr]"
              >
                <EmmaPresence state="idle" />
                <div className="flex flex-col justify-center p-6 sm:p-10">
                  <p className="text-xs font-semibold text-rose-600">你的專屬穿搭顧問</p>
                  <h1 className="mt-1 text-2xl font-bold text-rose-950">穿搭顧問 Emma</h1>
                  <p className="mt-4 text-base leading-relaxed text-rose-900 sm:text-lg">
                    正在進入對話…
                  </p>
                </div>
              </div>
            ) : (
              <BotHeader condition={condition} />
            )}
            <div className="rounded-xl border border-dashed border-gray-300 bg-white/80 p-6 text-center text-sm text-gray-600">
              即將開始正式聊天
            </div>
          </div>
        )}

        {currentStep === 'chat' && (
          <div className="space-y-4">
            {condition.anthropomorphism === 'low' && (
              <BotHeader condition={condition} variant="compact" />
            )}
            {timingNotice && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {timingNotice}
              </div>
            )}
            <ChatInterface
              participantData={participantData}
              condition={condition}
              onUpdateData={(data) => {
                setParticipantData(data);
                saveParticipantDraft(data);
              }}
              onOpenSummary={handleOpenSummary}
              summaryGateNotice={
                condition.proactivity === 'low' &&
                summaryGateAttempts > 0 &&
                !participantData.proSummaryOpened
                  ? proSummaryGateMessage('low')
                  : ''
              }
              summaryGateAttempts={summaryGateAttempts}
              chatLocked={chatLocked}
              minChatMs={MIN_CHAT_MS}
              maxChatMs={MAX_CHAT_MS}
              elapsedMs={elapsedMs}
              minUserMessages={MIN_USER_MESSAGES}
            />
            <div className="rounded-lg border border-gray-200 bg-white p-4">
              <p className="text-sm text-gray-600">
                請至少與 AI 顧問完成 3 次互動，並體驗滿 3 分鐘後查看推薦。最多互動 5 分鐘。
              </p>
              <p className="mt-2 text-sm text-gray-700">
                目前進度：訊息 {userMessageCount}/{MIN_USER_MESSAGES}；
                時間 {Math.floor(elapsedMs / 1000)}/{Math.floor(MIN_CHAT_MS / 1000)} 秒
              </p>
              {!canViewRecommendation && missingHints.length > 0 && (
                <p className="mt-2 text-sm font-medium text-amber-800">
                  {missingHints.join('；')}。
                </p>
              )}
              {chatLocked && (
                <p className="mt-2 text-sm font-semibold text-rose-700">
                  已達互動上限（5 分鐘），請查看推薦結果。
                </p>
              )}
              {elapsedMs >= MAX_CHAT_MS && !metMinMessages && (
                <p className="mt-2 text-sm font-semibold text-amber-800">
                  已達 5 分鐘，但仍需至少再送出 {MIN_USER_MESSAGES - userMessageCount}{' '}
                  則訊息才能查看推薦。
                </p>
              )}
              {/* 低主動性不在這裡提示或放按鈕：入口只有聊天區下方那一顆，由使用者自己發起。 */}
              {condition.proactivity === 'high' &&
                canViewRecommendation &&
                !participantData.proSummaryOpened && (
                  <div
                    ref={summaryGateRef}
                    data-testid="pro-summary-gate"
                    className="mt-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3"
                  >
                    <p className="text-sm font-medium leading-relaxed text-slate-800">
                      {proSummaryGateMessage('high')}
                    </p>
                  </div>
                )}
              <button
                type="button"
                onClick={handleViewRecommendation}
                disabled={!canViewRecommendation}
                className="mt-3 w-full rounded-lg bg-blue-600 px-4 py-3 font-bold text-white transition disabled:cursor-not-allowed disabled:bg-gray-300"
              >
                查看推薦結果
              </button>
            </div>

            {showMaxTimeDialog && canViewRecommendation && (
              <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 px-4">
                <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
                  <h3 className="text-lg font-bold text-gray-900">已達互動上限</h3>
                  <p className="mt-2 text-sm leading-relaxed text-gray-700">
                    {participantData.proSummaryOpened
                      ? '已達 5 分鐘互動上限。目前需求已確認，請進入推薦結果頁面。'
                      : condition.proactivity === 'low'
                        ? '已達 5 分鐘互動上限，請查看推薦結果。'
                        : proSummaryGateMessage('high')}
                  </p>
                  {participantData.proSummaryOpened ? (
                    <button
                      type="button"
                      onClick={handleViewRecommendation}
                      className="mt-4 w-full rounded-lg bg-blue-600 px-4 py-3 font-bold text-white"
                    >
                      前往查看推薦結果
                    </button>
                  ) : condition.proactivity === 'low' ? (
                    <button
                      type="button"
                      data-testid="max-time-view-recommendation"
                      onClick={() => {
                        setShowMaxTimeDialog(false);
                        setMaxDialogDismissed(true);
                        handleViewRecommendation();
                      }}
                      className="mt-4 w-full rounded-lg bg-blue-600 px-4 py-3 font-bold text-white"
                    >
                      前往查看推薦結果
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMaxTimeDialog(false);
                        setMaxDialogDismissed(true);
                      }}
                      className="mt-4 w-full rounded-lg bg-slate-700 px-4 py-3 font-bold text-white"
                    >
                      返回確認
                    </button>
                  )}
                </div>
              </div>
            )}

            <OverlayModal
              open={summaryOpen}
              title="目前需求整理"
              onClose={() => setSummaryOpen(false)}
            >
              <div data-testid="pro-summary-board" className="space-y-3">
                {condition.proactivity === 'high' && (
                  <p
                    data-testid="pro-summary-auto-helper"
                    className="text-sm leading-relaxed text-slate-600"
                  >
                    {PRO_SUMMARY_AUTO_HELPER}
                  </p>
                )}
                {summaryText.split('\n').map((line) => (
                  <p
                    key={line}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-900 sm:text-base"
                  >
                    {line}
                  </p>
                ))}
              </div>
            </OverlayModal>
          </div>
        )}

        {currentStep === 'recommendation' && displayOutfit && (
          <div className="space-y-3">
            <RecommendationCard
              outfit={displayOutfit}
              condition={condition}
              recommendationText={participantData.finalRecommendationText}
              participantData={participantData}
              chatLog={participantData.chatLog}
              onSurveyClick={handleSurveyClick}
              onViewChatLog={handleViewChatLog}
              onDirectChecksComplete={handleDirectChecksComplete}
            />
          </div>
        )}
      </div>
    </div>
  );
}
