'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RecommendationRecap } from '@/components/RecommendationRecap';
import { SurveyForm } from '@/components/SurveyForm';
import { getCondition } from '@/lib/conditions';
import {
  ParticipantData,
  clearParticipantDraft,
  endExperimentSession,
  generateCompletionCode,
  getParticipantDraft,
  normalizeParticipantData,
  saveParticipantData,
  saveParticipantDraft,
  fetchExperimentAssignment,
  applyServerAssignment,
} from '@/lib/dataRecorder';
import { getOutfit } from '@/lib/outfits';

export default function SurveyPageContent() {
  const router = useRouter();
  const [participantData, setParticipantData] = useState<ParticipantData | null>(null);
  const [completed, setCompleted] = useState(false);
  const [completionCode, setCompletionCode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const draft = getParticipantDraft();
    if (!draft) {
      router.push('/pre');
      return;
    }

    const normalized = normalizeParticipantData(draft);
    if (!normalized.expectedOutfitBeforeAI || !normalized.finalRecommendedOutfit) {
      router.push('/chat');
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const assignment = await fetchExperimentAssignment();
        if (cancelled) return;
        const condition = getCondition(assignment.conditionId);
        if (!condition || assignment.participantId !== normalized.participantId) {
          router.push('/pre');
          return;
        }
        const synced = applyServerAssignment(normalized, assignment, {
          explainability: condition.explainability,
          twoSidedMessage: condition.twoSidedMessage,
          anthropomorphism: condition.anthropomorphism,
          proactivity: condition.proactivity,
        });
        finishSurveyLoad(synced);
      } catch {
        if (!cancelled) router.push('/pre');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router]);

  const finishSurveyLoad = (normalized: ParticipantData) => {

    if (normalized.questionnaireCompletedAt) {
      setCompletionCode(normalized.completionCode ?? '');
      setCompleted(true);
      setParticipantData(normalized);
      return;
    }

    if (!normalized.surveyPageEnteredAt) {
      const withEntry: ParticipantData = {
        ...normalized,
        surveyPageEnteredAt: new Date().toISOString(),
      };
      setParticipantData(withEntry);
      saveParticipantDraft(withEntry);
      void saveParticipantData(withEntry);
      return;
    }

    setParticipantData(normalized);
  };

  const handleViewChatLog = () => {
    if (!participantData || participantData.viewedChatLog) return;

    const updated: ParticipantData = {
      ...participantData,
      viewedChatLog: true,
      viewedChatLogAt: new Date().toISOString(),
      viewedChatLogFrom: 'survey',
    };
    setParticipantData(updated);
    saveParticipantDraft(updated);
    void saveParticipantData(updated);
  };

  const handleSubmit = async (responses: Record<string, number>) => {
    if (!participantData || submitting) return;

    setSubmitting(true);
    let assignedData = participantData;
    try {
      const assignment = await fetchExperimentAssignment();
      const assignedCondition = getCondition(assignment.conditionId);
      if (!assignedCondition || assignment.participantId !== participantData.participantId) {
        setSubmitting(false);
        router.push('/pre');
        return;
      }
      assignedData = applyServerAssignment(participantData, assignment, {
        explainability: assignedCondition.explainability,
        twoSidedMessage: assignedCondition.twoSidedMessage,
        anthropomorphism: assignedCondition.anthropomorphism,
        proactivity: assignedCondition.proactivity,
      });
    } catch {
      setSubmitting(false);
      router.push('/pre');
      return;
    }

    const code = assignedData.completionCode || generateCompletionCode(assignedData.participantId);
    const completedData: ParticipantData = {
      ...assignedData,
      questionnaireResponses: responses,
      questionnaireCompletedAt: new Date().toISOString(),
      completionCode: code,
      sessionEndTime: new Date().toISOString(),
    };

    await saveParticipantData(completedData);
    clearParticipantDraft();
    await endExperimentSession();
    setCompletionCode(code);
    setCompleted(true);
    setSubmitting(false);
  };

  if (!participantData) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-600">載入問卷中...</p>
      </div>
    );
  }

  if (completed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
        <div className="max-w-lg rounded-lg bg-white p-8 text-center shadow-lg">
          <h1 className="text-2xl font-bold text-gray-900">感謝您完成問卷</h1>
          <p className="mt-4 text-gray-700">您的回答已成功送出，感謝參與本研究。</p>
          {completionCode && (
            <div className="mt-6 rounded-lg bg-blue-50 p-4">
              <p className="text-sm text-gray-600">完成代碼</p>
              <p className="mt-1 text-xl font-bold text-blue-700">{completionCode}</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  const condition = getCondition(participantData.conditionId);
  const outfit = getOutfit(participantData.finalRecommendedOutfit);

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="text-center">
          <h1 className="text-2xl font-bold text-gray-900">實驗問卷</h1>
          <p className="mt-2 text-sm text-gray-600">
            請根據剛才與 AI 穿搭顧問的互動與推薦結果填答。所有題目皆為必填。
          </p>
          <p className="mt-1 text-xs text-gray-500">Participant ID: {participantData.participantId}</p>
        </header>

        {condition && outfit && (
          <RecommendationRecap
            outfit={outfit}
            condition={condition}
            recommendationText={participantData.finalRecommendationText}
            chatLog={participantData.chatLog}
            participantData={participantData}
            onViewChatLog={handleViewChatLog}
          />
        )}

        <SurveyForm onSubmit={handleSubmit} submitting={submitting} />
      </div>
    </div>
  );
}
