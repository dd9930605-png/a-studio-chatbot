'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { OutfitCategoryForm } from '@/components/OutfitCategoryForm';
import { FavoriteOutfitForm } from '@/components/FavoriteOutfitForm';
import { OutfitPkForm } from '@/components/OutfitPkForm';
import { ExpectedOutfitForm } from '@/components/ExpectedOutfitForm';
import {
  ParticipantData,
  getParticipantDraft,
  initializeParticipantData,
  fetchNextSerialCode,
  fetchExperimentAssignment,
  startExperimentSession,
  saveExperimentSession,
  applyServerAssignment,
  saveParticipantData,
  saveParticipantDraft,
} from '@/lib/dataRecorder';
import { getCondition } from '@/lib/conditions';
import {
  OutfitCategory,
  getOutfitPools,
  resolveFinalOutfit,
  getOutfit,
} from '@/lib/outfits';
import { emptyChatPreferences } from '@/lib/chatPreferences';
import { buildFinalRecommendationText } from '@/lib/surpriseRecommendation';
import { captureSurveyEntry } from '@/lib/surveyReturn';
import { PkRoundRecord, summarizeTournamentPk } from '@/lib/outfitPk';
import { getAllOutfitIds } from '@/lib/looks';

type PreStep = 'category' | 'favorite' | 'pk' | 'expected';

export default function PrePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [participantData, setParticipantData] = useState<ParticipantData | null>(null);
  const [bootError, setBootError] = useState('');
  const [currentStep, setCurrentStep] = useState<PreStep>('category');

  useEffect(() => {
    captureSurveyEntry(searchParams.get('return_url'));

    let cancelled = false;

    const bootstrap = async () => {
      try {
        const draft = getParticipantDraft();
        const assignment = await startExperimentSession({
          resumeParticipantId: draft?.participantId ?? null,
        });
        const cond = getCondition(assignment.conditionId);
        if (!cond) {
          router.push('/');
          return;
        }
        saveExperimentSession({
          conditionId: assignment.conditionId,
          surpriseMode: assignment.surpriseMode,
        });
        const serialCode = await fetchNextSerialCode();
        if (cancelled) return;

        const base = initializeParticipantData(
          assignment.participantId,
          assignment.conditionId,
          assignment.surpriseMode,
          {
            explainability: cond.explainability,
            twoSidedMessage: cond.twoSidedMessage,
            anthropomorphism: cond.anthropomorphism,
            proactivity: cond.proactivity,
          },
        );

        setParticipantData({
          ...base,
          completionCode: serialCode,
        });
      } catch {
        if (!cancelled) {
          setBootError('實驗工作階段無法建立，請重新整理後再試。');
        }
      }
    };

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  if (!participantData) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-600">{bootError || '載入中...'}</p>
      </div>
    );
  }

  const eligibleOutfitIds = participantData.allowedOutfits;
  const visibleOutfitIds = getAllOutfitIds();

  const handleCategorySubmit = (category: OutfitCategory) => {
    const pools = getOutfitPools(category);
    setParticipantData({
      ...participantData,
      selectedOutfitCategory: category,
      allowedOutfits: pools.allowedOutfits,
      blockedOutfits: pools.blockedOutfits,
    });
    setCurrentStep('favorite');
  };

  const handleFavoriteSubmit = (favoriteOutfitId: string) => {
    if (!visibleOutfitIds.includes(favoriteOutfitId)) {
      alert('請選擇有效的穿搭。');
      return;
    }
    setParticipantData({
      ...participantData,
      favoriteOutfitId,
    });
    setCurrentStep('pk');
  };

  const handlePkComplete = (pkRounds: PkRoundRecord[]) => {
    const summary = summarizeTournamentPk(participantData.favoriteOutfitId, pkRounds);
    setParticipantData({
      ...participantData,
      pkRounds,
      favoritePkWins: summary.favoritePkWins,
      favoritePkAppearances: summary.favoritePkAppearances,
      pkConsistencyWithFavorite: summary.pkConsistencyWithFavorite,
      pkFinalChallengerId: summary.pkFinalChallengerId,
      pkFinalWinnerId: summary.pkFinalWinnerId,
      favoriteRetainedInFinalPK: summary.favoriteRetainedInFinalPK,
    });
    setCurrentStep('expected');
  };

  const handleExpectedSubmit = async (expectedOutfitBeforeAI: string) => {
    let assignedData = participantData;
    try {
      const assignment = await fetchExperimentAssignment();
      const assignedCondition = getCondition(assignment.conditionId);
      if (!assignedCondition || assignment.participantId !== participantData.participantId) {
        alert('實驗工作階段無效，請重新整理後再試。');
        return;
      }
      assignedData = applyServerAssignment(participantData, assignment, {
        explainability: assignedCondition.explainability,
        twoSidedMessage: assignedCondition.twoSidedMessage,
        anthropomorphism: assignedCondition.anthropomorphism,
        proactivity: assignedCondition.proactivity,
      });
    } catch {
      alert('實驗工作階段無效，請重新整理後再試。');
      return;
    }

    const condition = getCondition(assignedData.conditionId);
    if (!condition) return;

    if (!visibleOutfitIds.includes(expectedOutfitBeforeAI)) {
      alert('請選擇有效的穿搭。');
      return;
    }

    try {
      // surprise 推薦只依 expectedOutfitBeforeAI；favoriteOutfitId / PK 不進入此邏輯
      const { finalRecommendedOutfit, surpriseCandidateOutfits } = resolveFinalOutfit({
        surpriseMode: assignedData.surpriseMode as 'surprise' | 'no_surprise',
        expectedOutfitBeforeAI,
        allowedOutfits: assignedData.allowedOutfits,
        blockedOutfits: assignedData.blockedOutfits,
      });

      const outfit = finalRecommendedOutfit ? getOutfit(finalRecommendedOutfit) : undefined;
      const preferences = emptyChatPreferences();
      const recommendationText =
        outfit && condition
          ? buildFinalRecommendationText({
              condition,
              finalOutfitId: finalRecommendedOutfit,
              expectedOutfitBeforeAI,
              surpriseMode: assignedData.surpriseMode as 'surprise' | 'no_surprise',
              preferences,
            })
          : '';

      const completed: ParticipantData = {
        ...assignedData,
        expectedOutfitBeforeAI,
        finalRecommendedOutfit,
        surpriseCandidateOutfits,
        finalRecommendationText: recommendationText,
        expectationMismatch:
          assignedData.surpriseMode === 'surprise'
            ? null
            : expectedOutfitBeforeAI === finalRecommendedOutfit
              ? 0
              : 1,
      };

      saveParticipantDraft(completed);
      void saveParticipantData(completed);
      router.push('/chat');
    } catch (error) {
      alert(error instanceof Error ? error.message : '推薦邏輯發生錯誤');
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-gray-900">AI 穿搭顧問 — 前置問題</h1>
          <p className="mt-2 text-sm text-gray-500">請先回答以下問題，再開始與 AI 顧問互動</p>
        </div>

        {currentStep === 'category' && (
          <OutfitCategoryForm onSubmit={handleCategorySubmit} />
        )}

        {currentStep === 'favorite' && eligibleOutfitIds.length > 0 && (
          <FavoriteOutfitForm
            outfitIds={visibleOutfitIds}
            onSubmit={handleFavoriteSubmit}
          />
        )}

        {currentStep === 'pk' && participantData.favoriteOutfitId && (
          <OutfitPkForm
            favoriteOutfitId={participantData.favoriteOutfitId}
            eligibleOutfitIds={eligibleOutfitIds}
            onComplete={handlePkComplete}
          />
        )}

        {currentStep === 'expected' && eligibleOutfitIds.length > 0 && (
          <ExpectedOutfitForm
            outfitIds={visibleOutfitIds}
            onSubmit={handleExpectedSubmit}
          />
        )}
      </div>
    </div>
  );
}
