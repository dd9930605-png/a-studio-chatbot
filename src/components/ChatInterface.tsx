'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Condition, getCondition } from '@/lib/conditions';
import { EmmaPresence, EmmaPresenceState } from '@/components/EmmaPresence';
import { BRAND_LOGO_URL, getConditionShortName, getConditionTheme } from '@/lib/conditionTheme';
import { isProactiveNoteMessage } from '@/lib/proactiveNotes';
import { extractChatPreferences } from '@/lib/chatPreferences';
import { contextualizeUserMessagesForPreferences } from '@/lib/contextualPreferences';
import {
  ChatMessage,
  ParticipantData,
  extractUserMessages,
  fetchExperimentAssignment,
} from '@/lib/dataRecorder';
import type { CatalogCorrectionRule } from '@/lib/catalogBoundaries';
import type { ReplySource } from '@/lib/replySource';
import {
  PRO_SUMMARY_CTA_LABEL,
  PRO_SUMMARY_LOW_BUTTON,
  PRO_SUMMARY_LOW_HELPER,
} from '@/lib/needSummary';

interface ChatInterfaceProps {
  participantData: ParticipantData;
  condition: Condition;
  onUpdateData: (data: ParticipantData) => void;
  chatLocked: boolean;
  minChatMs: number;
  maxChatMs: number;
  elapsedMs: number;
  minUserMessages?: number;
  /** dataOverride：High PRO 自動開啟時帶入剛更新的對話資料，避免 React state 尚未 flush。 */
  onOpenSummary: (initiator: 'ai' | 'user', dataOverride?: ParticipantData) => void;
  /** 低主動性使用者想進結果頁但尚未確認需求時，顯示在唯一入口旁的網站提示。 */
  summaryGateNotice?: string;
  /** 每次被擋下就加一，用來把入口捲回畫面中。 */
  summaryGateAttempts?: number;
}

interface ChatApiResponse {
  relevant: boolean;
  reply: string;
  source: 'openai' | 'fallback';
  replySource?: ReplySource;
  catalogCorrectionRule?: CatalogCorrectionRule;
  replacedReply?: string;
  replacedReplySource?: ReplySource;
}

function createMessage(
  step: string,
  sender: ChatMessage['sender'],
  message: string,
  kind: ChatMessage['kind'] = 'text',
): ChatMessage {
  return {
    step,
    sender,
    message,
    timestamp: new Date().toISOString(),
    kind,
  };
}

function isRejectionMessage(message: string): boolean {
  return (
    message.includes('抱歉') ||
    message.includes('無關') ||
    message.includes('過短') ||
    message.includes('提示：') ||
    message.includes('請重新輸入') ||
    message.includes('重新回答')
  );
}

function getBotBubbleClass(message: string, theme: ReturnType<typeof getConditionTheme>): string {
  if (isRejectionMessage(message)) {
    return 'border border-amber-300 bg-amber-50 text-amber-950';
  }
  if (isProactiveNoteMessage(message)) {
    return theme.chatBotNoteClass;
  }
  return theme.chatBotBubbleClass;
}

export function ChatInterface({
  participantData,
  condition,
  onUpdateData,
  chatLocked,
  minChatMs,
  maxChatMs,
  elapsedMs,
  minUserMessages = 3,
  onOpenSummary,
  summaryGateNotice = '',
  summaryGateAttempts = 0,
}: ChatInterfaceProps) {
  const [inputValue, setInputValue] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResponding, setIsResponding] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const respondingTimeoutRef = useRef<number | null>(null);
  const summaryEntryRef = useRef<HTMLDivElement>(null);
  const theme = getConditionTheme(condition);
  const botShortName = getConditionShortName(condition);
  const isHighProactivity = condition.proactivity === 'high';

  useEffect(
    () => () => {
      if (respondingTimeoutRef.current !== null) {
        window.clearTimeout(respondingTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (summaryGateAttempts > 0) {
      summaryEntryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [summaryGateAttempts]);

  const userMessageCount =
    participantData.userMessageCount || extractUserMessages(participantData).length;
  const summaryUnlocked = userMessageCount >= 2;
  const remainingMinMs = Math.max(0, minChatMs - elapsedMs);
  const remainingMessages = Math.max(0, minUserMessages - userMessageCount);
  const elapsedSec = Math.floor(elapsedMs / 1000);
  const elapsedPercent = Math.min(100, (elapsedMs / maxChatMs) * 100);
  const minThresholdPercent = (minChatMs / maxChatMs) * 100;
  const metTime = elapsedMs >= minChatMs;
  const metMessages = userMessageCount >= minUserMessages;
  const timeStatus =
    elapsedMs >= maxChatMs && metMessages
      ? '已達 5 分鐘上限，請查看推薦結果。'
      : metTime && metMessages
        ? participantData.proSummaryOpened
          ? '已達基本互動時間與訊息數，現在可查看推薦結果。'
          : isHighProactivity
            ? '已達基本互動時間與訊息數。進入推薦結果前，請先完成目前需求確認。'
            : '已達基本互動時間與訊息數。'
        : [
            !metMessages ? `尚需 ${remainingMessages} 則互動訊息` : null,
            !metTime ? `請至少再互動 ${Math.ceil(remainingMinMs / 1000)} 秒` : null,
          ]
            .filter(Boolean)
            .join('；') + '。';

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const answer = inputValue.trim();
    if (!answer || isSubmitting || chatLocked) return;

    if (respondingTimeoutRef.current !== null) {
      window.clearTimeout(respondingTimeoutRef.current);
      respondingTimeoutRef.current = null;
    }
    setIsResponding(false);
    setIsSubmitting(true);
    setSubmitError('');

    const userMessage = createMessage('freeChat', 'user', answer);
    const logForPreferences = [...participantData.chatLog, userMessage];
    // 含本則短答與上一則顧問問題；背景狀態與評分輸入同源。
    const userMessages = contextualizeUserMessagesForPreferences(logForPreferences);
    const livePreferences = extractChatPreferences(userMessages);

    try {
      const assignment = await fetchExperimentAssignment();
      const assignedCondition = getCondition(assignment.conditionId);
      if (
        !assignedCondition ||
        assignment.participantId !== participantData.participantId
      ) {
        throw new Error('實驗工作階段無效');
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step: 'freeChat',
          question: 'free_chat',
          userInput: answer,
          conversationHistory: participantData.chatLog
            .filter((message) => message.sender === 'user' || message.sender === 'bot')
            .slice(-12),
          canRevealFinalRecommendation: false,
          experimentContext: {
            selectedOutfitCategory: participantData.selectedOutfitCategory as 'male' | 'female',
            allowedOutfits: participantData.allowedOutfits,
            expectedOutfitBeforeAI: participantData.expectedOutfitBeforeAI,
            finalRecommendedOutfit: participantData.finalRecommendedOutfit,
            surpriseMode: assignment.surpriseMode,
            chatPreferences: livePreferences,
            quickPreferences: {
              preferenceFormality: participantData.preferenceFormality,
              preferenceImpression: participantData.preferenceImpression,
              preferenceColor: participantData.preferenceColor,
            },
            userMessages,
            recentChatLog: logForPreferences.map((message) => ({
              sender: message.sender,
              message: message.message,
              kind: message.kind,
            })),
          },
          condition: {
            conditionId: assignedCondition.conditionId,
            botName: assignedCondition.botName,
            anthropomorphism: assignedCondition.anthropomorphism,
            proactivity: assignedCondition.proactivity,
            explainability: assignedCondition.explainability,
            twoSidedMessage: assignedCondition.twoSidedMessage,
            tone: assignedCondition.tone,
            avatarType: assignedCondition.avatarType,
          },
        }),
      });

      if (!response.ok) {
        throw new Error('AI 回覆服務暫時無法使用');
      }

      const result = (await response.json()) as ChatApiResponse;
      const botMessage: ChatMessage = {
        ...createMessage('freeChat', 'bot', result.reply),
        replySource: result.replySource ?? 'unknown',
        ...(result.replySource === 'catalog_correction' && {
          catalogCorrectionRule: result.catalogCorrectionRule,
          replacedReply: result.replacedReply,
          replacedReplySource: result.replacedReplySource,
        }),
      };
      const additions = [userMessage, botMessage];
      const nextUserMessageCount =
        [...participantData.chatLog, userMessage].filter((message) => message.sender === 'user').length;
      const now = new Date().toISOString();
      let proPatch: Partial<ParticipantData> = {};
      // High PRO：第二則使用者訊息後自動開啟需求整理一次（不再插入聊天 CTA）。
      const shouldAutoOpenSummary =
        isHighProactivity &&
        nextUserMessageCount >= 2 &&
        !participantData.proSummaryTriggeredOnce;

      if (shouldAutoOpenSummary) {
        proPatch = {
          proSummaryTriggeredOnce: true,
          proSummaryInitiator: 'ai',
          proSummaryEligibleAt: participantData.proSummaryEligibleAt ?? now,
        };
      } else if (nextUserMessageCount >= 2 && !participantData.proSummaryEligibleAt) {
        proPatch = { proSummaryEligibleAt: now };
      }

      const updatedData: ParticipantData = {
        ...participantData,
        ...proPatch,
        answers: {
          ...participantData.answers,
          usualStyleInput: participantData.answers.usualStyleInput
            ? `${participantData.answers.usualStyleInput}\n${answer}`
            : answer,
        },
        chatLog: [...participantData.chatLog, ...additions],
        userMessageCount: nextUserMessageCount,
      };

      onUpdateData(updatedData);
      if (shouldAutoOpenSummary) {
        onOpenSummary('ai', updatedData);
      }
      setInputValue('');
      setIsResponding(true);
      respondingTimeoutRef.current = window.setTimeout(() => {
        setIsResponding(false);
        respondingTimeoutRef.current = null;
      }, 2000);
    } catch {
      setSubmitError('送出失敗，請稍後再試。');
    } finally {
      setIsSubmitting(false);
    }
  };

  const submitButtonClass = theme.isPersona
    ? 'shrink-0 whitespace-nowrap rounded-xl bg-rose-500 px-6 py-3 font-bold text-white transition hover:bg-rose-600 disabled:cursor-not-allowed disabled:opacity-50'
    : 'shrink-0 whitespace-nowrap rounded-xl bg-neutral-900 px-6 py-3 font-bold text-white transition hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50';
  const emmaState: EmmaPresenceState = isSubmitting
    ? 'thinking'
    : inputValue.trim().length > 0
      ? 'listening'
      : isResponding
        ? 'responding'
        : 'idle';

  return (
    <div className={`flex flex-col ${theme.chatContainerClass}`}>
      <div className={theme.isPersona ? 'grid min-w-0 lg:grid-cols-[minmax(17rem,36%)_1fr]' : 'min-w-0'}>
        {theme.isPersona && <EmmaPresence state={emmaState} />}
        <div className="flex min-w-0 flex-col">
      <div
        className={`mx-4 mt-4 rounded-lg border px-3 py-2 text-sm ${
          metTime && metMessages
            ? 'border-green-200 bg-green-50 text-green-800'
            : 'border-amber-200 bg-amber-50 text-amber-900'
        }`}
      >
        <p className="font-semibold">
          互動時間：{Math.floor(elapsedSec / 60).toString().padStart(2, '0')}:
          {(elapsedSec % 60).toString().padStart(2, '0')} / 05:00
        </p>
        <p className="mt-1 font-semibold">
          互動訊息：{userMessageCount}/{minUserMessages}
        </p>
        <div className="mt-2 h-2 w-full rounded-full bg-white/70">
          <div
            className={`h-2 rounded-full transition-all ${metTime ? 'bg-green-500' : 'bg-amber-500'}`}
            style={{ width: `${elapsedPercent}%` }}
          />
        </div>
        <div className="mt-1 flex items-center justify-between text-xs">
          <span>開始</span>
          <span>3:00 達標</span>
          <span>5:00 結束</span>
        </div>
        <div className="relative mt-1 h-0">
          <span
            className="absolute -top-6 h-3 w-0.5 bg-gray-500/60"
            style={{ left: `${minThresholdPercent}%` }}
          />
        </div>
        <p className="mt-1">{timeStatus}</p>
      </div>

      <div className="max-h-[32rem] flex-1 space-y-3 overflow-y-auto p-4 sm:space-y-4 sm:p-6">
        {participantData.chatLog
          .filter((message) => !isProactiveNoteMessage(message.message))
          .map((message, index) => (
            message.sender === 'system' || message.kind === 'proSummaryUserAction' ? (
              <div
                key={`${message.timestamp}-${index}`}
                className="flex justify-center"
                data-testid="pro-summary-user-action"
              >
                <div className="max-w-[92%] rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-center text-xs text-slate-700 sm:text-sm">
                  {message.message}
                </div>
              </div>
            ) : (
            <div
              key={`${message.timestamp}-${index}`}
              className={`flex gap-2 ${message.sender === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {message.sender === 'bot' && !theme.isPersona && (
                <img src={BRAND_LOGO_URL} alt="" className={`${theme.avatarClass} mt-1 h-7 w-7`} />
              )}
              <div
                className={`max-w-[85%] px-4 py-3 ${
                  message.sender === 'user' ? theme.chatUserBubbleClass : getBotBubbleClass(message.message, theme)
                }`}
                data-testid={message.kind === 'proSummaryCta' ? 'pro-summary-cta' : undefined}
              >
                {message.sender === 'bot' && (
                  <p className="mb-1 text-xs font-semibold opacity-70">{botShortName}</p>
                )}
                <p className="whitespace-pre-line">{message.message}</p>
                {message.kind === 'proSummaryCta' && (
                  <button
                    type="button"
                    onClick={() => onOpenSummary('ai')}
                    className="mt-3 rounded-lg bg-white px-3 py-2 text-sm font-bold text-slate-900 shadow-sm"
                  >
                    {PRO_SUMMARY_CTA_LABEL}
                  </button>
                )}
              </div>
            </div>
            )
          ))}

      </div>

      {(isHighProactivity ? participantData.proSummaryTriggeredOnce : true) && (
        <div ref={summaryEntryRef} className="px-4 pb-2">
          {!isHighProactivity && (
            <p
              data-testid="pro-summary-low-helper"
              className="mb-2 text-sm leading-relaxed text-slate-600"
            >
              {PRO_SUMMARY_LOW_HELPER}
            </p>
          )}
          {summaryGateNotice && (
            <p
              data-testid="pro-summary-low-gate-notice"
              className="mb-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-sm font-medium leading-relaxed text-slate-800"
            >
              {summaryGateNotice}
            </p>
          )}
          <button
            type="button"
            data-testid={isHighProactivity ? 'pro-summary-reopen-button' : 'pro-summary-low-button'}
            disabled={!summaryUnlocked && !isHighProactivity}
            onClick={() => {
              if (!isHighProactivity && !summaryUnlocked) return;
              // High：維持 initiator=ai，避免誤記成使用者主動發起；Low：記錄自行點選。
              onOpenSummary(isHighProactivity ? 'ai' : 'user');
            }}
            className={`w-full rounded-lg border bg-white px-4 py-3 text-sm font-bold text-slate-800 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
              summaryGateNotice ? 'border-slate-700 ring-2 ring-slate-400' : 'border-slate-300'
            }`}
          >
            {PRO_SUMMARY_LOW_BUTTON}
          </button>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className={`border-t p-4 ${theme.isPersona ? 'border-rose-100' : 'border-neutral-200'}`}
      >
        {submitError && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{submitError}</p>}
        <div className="flex gap-3">
          <input
            type="text"
            value={inputValue}
            maxLength={500}
            onChange={(event) => setInputValue(event.target.value)}
            disabled={isSubmitting || chatLocked}
            className={`min-w-0 flex-1 border px-4 py-3 focus:outline-none disabled:bg-gray-100 ${
              theme.isPersona
                ? 'rounded-xl border-rose-200 focus:border-rose-400'
                : 'rounded-xl border-neutral-300 focus:border-neutral-500'
            }`}
            placeholder={
              chatLocked
                ? '已達聊天上限，請查看推薦結果'
                : isSubmitting
                  ? theme.isPersona
                    ? 'Emma 正在思考回覆...'
                    : '回覆產生中...'
                  : theme.isPersona
                    ? '有什麼想法都可以告訴我…'
                    : '請輸入穿搭相關訊息…'
            }
          />
          <button type="submit" disabled={!inputValue.trim() || isSubmitting || chatLocked} className={submitButtonClass}>
            {isSubmitting ? '處理中...' : '送出'}
          </button>
        </div>
      </form>

        </div>
      </div>
    </div>
  );
}
