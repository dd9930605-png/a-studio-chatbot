import { ParticipantData } from '@/lib/dataRecorder';
import { contextualizeUserMessagesForPreferences } from '@/lib/contextualPreferences';
import {
  ColorFamily,
  ColorToken,
  BottomKind,
  FitLevel,
  getLookFeatures,
} from '@/data/lookFeatures';
import {
  detectBottomPreference,
  detectUnavailableBottomRequests,
  detectUnavailableColorRequests,
  hasDislikePolarity,
  hasStrongDislikePolarity,
  outfitIsSkirt,
} from '@/lib/catalogBoundaries';
import {
  clauseColorFamily,
  clauseColorTokens,
  clauseMentionsStripe,
  clauseMentionsTie,
  includesUnnegated,
  isAcceptanceNotRequest,
  isOffTopicForPreferences,
  isSoftNegative,
  isStrongLike,
  isStrongNegative,
  isWeakPreference,
  isWeakStandalone,
  splitPreferenceClauses,
} from '@/lib/preferenceLanguage';
import { getOutfit } from '@/lib/outfits';

export type ColorKey = ColorToken;
export type { ColorFamily, BottomKind, FitLevel };

/** 版型三級見 lookFeatures：structured / relaxed / oversized */

export interface ChatPreferences {
  dislikedColors: ColorKey[];
  /** 使用者多次或強烈拒絕的色系（硬排除） */
  strongDislikedColors: ColorKey[];
  likedColors: ColorKey[];
  /** 硬排除的版型層級（通常只有 oversized） */
  avoidedFitLevels: FitLevel[];
  /** 加分的版型層級 */
  preferredFitLevels: FitLevel[];
  /** 僅扣分、不整批剔除的版型（例如不喜歡太合身） */
  softAvoidFitLevels: FitLevel[];
  wantsFormal: boolean;
  /** 明確表示不要過度正式／專業；與 wantsFormal 互斥 */
  wantsLessFormal: boolean;
  dislikesSkirt: boolean;
  dislikesJeans: boolean;
  /** 不喜歡西褲 */
  dislikesDressPants: boolean;
  /** 不喜歡寬褲 */
  dislikesWidePants: boolean;
  /** 不喜歡名稱含工裝的搭配（工裝不進加分池，厭惡時仍可排除） */
  dislikesCargo: boolean;
  /** 不喜歡穿褲（女裝可改推裙） */
  dislikesPants: boolean;
  /** 偏好牛仔褲 */
  prefersJeans: boolean;
  /** 偏好西褲 */
  prefersDressPants: boolean;
  /** 偏好寬褲（庫存評分池內） */
  prefersWidePants: boolean;
  prefersPants: boolean;
  prefersSkirt: boolean;
  matchedStyleKeywords: string[];
  requestedUnavailableColors: string[];
  /** 想要但庫存沒有／不納入評分池的下裝（如工裝褲） */
  requestedUnavailableBottoms: string[];
  likedColorFamily: ColorFamily | null;
  dislikedColorFamily: ColorFamily | null;
  avoidsTie: boolean;
  likesStripe: boolean;
  dislikesStripe: boolean;
}

const COLOR_LABELS: Record<ColorKey, string> = {
  white: '白色',
  beige: '米白',
  black: '黑色',
  lightBlue: '淺藍',
  darkBlue: '深藍',
  gray: '灰色',
  darkGray: '深灰',
  brown: '棕色',
};

function colorLabel(color: ColorKey): string {
  return COLOR_LABELS[color];
}

const SOFT_DISLIKE_MARKERS = ['不喜歡', '不太喜歡', '怕穿', '較不喜歡', '沒那麼喜歡', '不太適合我'];

const LIKE_MARKERS = ['喜歡', '偏好', '想要', '希望', '傾向', '比較想', '愛', '偏向'];

const FORMAL_MARKERS = [
  '正式',
  '專業',
  '穩重',
  '保守',
  '嚴肅',
  '體面',
  '得體',
  '西裝',
  '襯衫領帶',
];

const LESS_FORMAL_PATTERN =
  /(?:不想(?:要)?|不要|不希望|避免|怕)(?:穿得|看起來|顯得|太|那麼|過度|很|過於|太過)*(?:正式|專業|嚴肅|保守)|(?:正式|專業|嚴肅)感?(?:不要太多|太多了|過頭)/;

const SKIRT_DISLIKE_MARKERS = ['不要裙', '不喜歡裙', '討厭裙', '不穿裙', '別推裙'];
const JEANS_DISLIKE_MARKERS = [
  '不要牛仔',
  '不喜歡牛仔',
  '討厭牛仔',
  '不穿牛仔',
  '別推牛仔',
];
const JEANS_LIKE_MARKERS = [
  '喜歡牛仔',
  '想要牛仔',
  '偏好牛仔',
  '想穿牛仔',
  '比較喜歡牛仔',
  '偏向牛仔',
  '牛仔好了',
  'jeans',
  'Jeans',
];
const DRESS_PANTS_DISLIKE_MARKERS = [
  '不要西褲',
  '不要西裝褲',
  '不喜歡西褲',
  '不喜歡西裝褲',
  '討厭西褲',
  '討厭西裝褲',
  '不穿西褲',
  '不穿西裝褲',
  '別推西褲',
  '別推西裝褲',
];
const DRESS_PANTS_LIKE_MARKERS = [
  '喜歡西褲',
  '喜歡西裝褲',
  '想要西褲',
  '想要西裝褲',
  '偏好西褲',
  '偏好西裝褲',
  '想穿西褲',
  '想穿西裝褲',
  '比較喜歡西褲',
  '比較喜歡西裝褲',
  '特別喜歡西褲',
  '特別喜歡西裝褲',
  '偏向西褲',
  '偏向西裝褲',
  '西褲好了',
  '西裝褲好了',
];
const WIDE_PANTS_DISLIKE_MARKERS = [
  '不要寬褲',
  '不喜歡寬褲',
  '討厭寬褲',
  '不穿寬褲',
  '別推寬褲',
];
const WIDE_PANTS_LIKE_MARKERS = [
  '喜歡寬褲',
  '想要寬褲',
  '偏好寬褲',
  '想穿寬褲',
  '比較喜歡寬褲',
  '偏向寬褲',
  '寬褲好了',
  '寬寬的褲',
  '寬寬的褲子',
];
/** 不喜歡商品名稱含「工裝」的搭配（不把工裝當加分偏好） */
const CARGO_DISLIKE_MARKERS = [
  '不要工裝',
  '不喜歡工裝',
  '討厭工裝',
  '不穿工裝',
  '別推工裝',
];

export function getOutfitBottomKind(outfitId: string): BottomKind {
  return getLookFeatures(outfitId).bottom;
}

function outfitNameHasCargo(outfitId: string): boolean {
  return getLookFeatures(outfitId).cargo;
}

const STYLE_KEYWORDS = [
  '簡約',
  '簡單',
  '乾淨',
  '俐落',
  '韓系',
  '清爽',
  '時尚',
  '知性',
  '親切',
  '自然',
  '極簡',
  '通勤',
  '層次穿搭',
  '商務休閒',
  '半正式',
  '古著',
  '復古',
  'vintage',
  '個性風格',
  '街頭',
  '正式專業',
  '襯衫領帶',
  '柔和專業',
];

function fitLevelLabel(level: FitLevel): string {
  if (level === 'structured') return '較俐落版型';
  if (level === 'relaxed') return '適中寬版';
  return '過於寬鬆／工裝感';
}

/** 不喜歡「太寬鬆」→ 只避開 oversized，不刪掉多數 relaxed */
const AVOID_OVERSIZED_MARKERS = [
  '不喜歡太寬',
  '不喜歡寬鬆',
  '不要太寬',
  '不要寬鬆',
  '討厭寬鬆',
  '太寬鬆',
  '別太寬',
  '不要oversize',
  '不喜歡oversize',
  '不要工裝',
  '不喜歡工裝',
  '太寬大',
];
const PREFER_STRUCTURED_MARKERS = [
  '喜歡合身',
  '想要合身',
  '偏好合身',
  '比較合身',
  '想穿合身',
  '喜歡修身',
  '想要修身',
  '合身一點',
  '修身一點',
  '可以合身',
  '不要太寬鬆',
  '別太寬鬆',
  '俐落一點',
  '看起來俐落',
  '合身ㄧ點',
];
const PREFER_RELAXED_MARKERS = [
  '喜歡寬鬆',
  '想要寬鬆',
  '偏好寬鬆',
  '比較寬鬆',
  '想穿寬鬆',
  '喜歡oversize',
  '想要oversize',
  '寬鬆一點',
  '可以寬鬆',
  '喜歡寬版',
  '想要寬版',
  '寬寬的',
];
const SOFT_AVOID_STRUCTURED_MARKERS = [
  '不喜歡太合身',
  '不要太合身',
  '太合身',
  '不要太貼',
  '不喜歡貼身',
  '不要緊身',
  '不喜歡緊身',
];

function messageMentionsFitPreference(message: string): {
  avoided: FitLevel[];
  preferred: FitLevel[];
  softAvoid: FitLevel[];
} {
  const avoided: FitLevel[] = [];
  const preferred: FitLevel[] = [];
  const softAvoid: FitLevel[] = [];

  const lower = message.toLowerCase();

  if (
    AVOID_OVERSIZED_MARKERS.some((m) => includesUnnegated(message, m) || message.includes(m)) ||
    (isStrongNegative(message) && /寬鬆|太寬|oversize|工裝寬/i.test(message))
  ) {
    avoided.push('oversized');
  }

  if (
    PREFER_STRUCTURED_MARKERS.some((m) => includesUnnegated(message, m)) ||
    (isStrongLike(message) && /合身|修身|俐落/.test(message) && !isStrongNegative(message))
  ) {
    preferred.push('structured');
  }

  if (
    PREFER_RELAXED_MARKERS.some((m) => includesUnnegated(message, m)) ||
    (isStrongLike(message) && /寬鬆|寬版|oversize/i.test(lower) && !isStrongNegative(message))
  ) {
    preferred.push('relaxed');
  }

  if (
    SOFT_AVOID_STRUCTURED_MARKERS.some((m) => message.includes(m)) ||
    (isAnyDislikeMessage(message) && /合身|修身|貼身|緊身|太貼/.test(message))
  ) {
    softAvoid.push('structured');
  }

  return { avoided, preferred, softAvoid };
}

function detectColorsInText(text: string): ColorKey[] {
  return clauseColorTokens(text);
}

function isStrongDislikeMessage(text: string): boolean {
  return hasStrongDislikePolarity(text);
}

function isAnyDislikeMessage(text: string): boolean {
  if (hasDislikePolarity(text)) return true;
  return SOFT_DISLIKE_MARKERS.some((marker) => text.includes(marker));
}

function hasLikeMarker(text: string): boolean {
  if (isAnyDislikeMessage(text)) return false;
  return LIKE_MARKERS.some((marker) => text.includes(marker));
}

function countColorDislikeMentions(userMessages: string[], color: ColorKey): number {
  let count = 0;
  for (const message of userMessages) {
    if (isAnyDislikeMessage(message) && clauseColorTokens(message).includes(color)) {
      count += 1;
    }
  }
  return count;
}

export function emptyChatPreferences(): ChatPreferences {
  return {
    dislikedColors: [],
    strongDislikedColors: [],
    likedColors: [],
    avoidedFitLevels: [],
    preferredFitLevels: [],
    softAvoidFitLevels: [],
    wantsFormal: false,
    wantsLessFormal: false,
    dislikesSkirt: false,
    dislikesJeans: false,
    dislikesDressPants: false,
    dislikesWidePants: false,
    dislikesCargo: false,
    dislikesPants: false,
    prefersJeans: false,
    prefersDressPants: false,
    prefersWidePants: false,
    prefersPants: false,
    prefersSkirt: false,
    matchedStyleKeywords: [],
    requestedUnavailableColors: [],
    requestedUnavailableBottoms: [],
    likedColorFamily: null,
    dislikedColorFamily: null,
    avoidsTie: false,
    likesStripe: false,
    dislikesStripe: false,
  };
}

export function extractChatPreferences(userMessages: string[]): ChatPreferences {
  const disliked = new Set<ColorKey>();
  const strongDisliked = new Set<ColorKey>();
  const liked = new Set<ColorKey>();
  const dislikedFits = new Set<FitLevel>();
  const preferredFits = new Set<FitLevel>();
  const softAvoidFits = new Set<FitLevel>();
  let wantsFormal = false;
  let wantsLessFormal = false;
  let dislikesSkirt = false;
  let dislikesJeans = false;
  let dislikesDressPants = false;
  let dislikesWidePants = false;
  let dislikesCargo = false;
  let dislikesPants = false;
  let prefersJeans = false;
  let prefersDressPants = false;
  let prefersWidePants = false;
  let likedColorFamily: ColorFamily | null = null;
  let dislikedColorFamily: ColorFamily | null = null;
  let colorFamilyStrength: 'strong' | 'weak' | null = null;
  let avoidsTie = false;
  let likesStripe = false;
  let dislikesStripe = false;
  const matchedStyleKeywords = new Set<string>();

  const relevantMessages = userMessages.filter((message) => !isOffTopicForPreferences(message));

  for (const message of relevantMessages) {
    const clauses = splitPreferenceClauses(message);

    for (const clause of clauses) {
      if (isWeakStandalone(clause)) continue;
      const colors = detectColorsInText(clause);
      const family = clauseColorFamily(clause);
      const weak = isWeakPreference(clause);
      const acceptOnly = isAcceptanceNotRequest(clause);
      const softNeg = isSoftNegative(clause);
      const strongNeg = isStrongNegative(clause);
      const strongLike = isStrongLike(clause);

      if (family) {
        if (softNeg || strongNeg) {
          dislikedColorFamily = family;
          if (likedColorFamily === family) likedColorFamily = null;
        } else if (acceptOnly || weak) {
          if (colorFamilyStrength !== 'strong') {
            likedColorFamily = family;
            colorFamilyStrength = 'weak';
          }
        } else if (strongLike || family) {
          likedColorFamily = family;
          colorFamilyStrength = 'strong';
          if (dislikedColorFamily === family) dislikedColorFamily = null;
        }
      }

      if (colors.length > 0) {
        if (softNeg || strongNeg) {
          colors.forEach((color) => {
            disliked.add(color);
            liked.delete(color);
          });
          if (isStrongDislikeMessage(clause) || strongNeg) {
            colors.forEach((color) => strongDisliked.add(color));
          }
        } else if ((strongLike || (!weak && !acceptOnly && hasLikeMarker(clause))) && !weak) {
          colors.forEach((color) => {
            liked.add(color);
            disliked.delete(color);
          });
        }
      }

      if (clauseMentionsTie(clause) && strongNeg) avoidsTie = true;
      if (clauseMentionsStripe(clause)) {
        if (strongNeg) {
          dislikesStripe = true;
          likesStripe = false;
        } else if (strongLike && !weak) {
          likesStripe = true;
        }
      }

      const scoped = clause.replace(/西裝褲/g, '　');
      if (LESS_FORMAL_PATTERN.test(scoped)) {
        wantsLessFormal = true;
        wantsFormal = false;
      } else if (
        // 「希望給人的感覺偏專業」是形象，不是正式度；避免短答還原後誤寫入 wantsFormal。
        !/(給人的感覺|希望呈現|面試形象|什麼感覺)/.test(scoped) &&
        FORMAL_MARKERS.some((marker) => scoped.includes(marker)) &&
        !acceptOnly &&
        !softNeg &&
        !strongNeg &&
        !weak &&
        !wantsLessFormal
      ) {
        wantsFormal = true;
      }

      if (!strongNeg && !softNeg) {
        for (const keyword of STYLE_KEYWORDS) {
          if (clause.toLowerCase().includes(keyword.toLowerCase())) {
            matchedStyleKeywords.add(keyword);
          }
        }
      } else {
        for (const keyword of STYLE_KEYWORDS) {
          const isolated = clause.replace(/不要太正式|不要太專業|不太正式/g, '');
          if (isolated.toLowerCase().includes(keyword.toLowerCase()) && !strongNeg) {
            matchedStyleKeywords.add(keyword);
          }
        }
      }
    }

    const fitPref = messageMentionsFitPreference(message);
    fitPref.avoided.forEach((fit) => {
      dislikedFits.add(fit);
      preferredFits.delete(fit);
    });
    fitPref.preferred.forEach((fit) => {
      if (!dislikedFits.has(fit)) preferredFits.add(fit);
    });
    fitPref.softAvoid.forEach((fit) => softAvoidFits.add(fit));

    if (SKIRT_DISLIKE_MARKERS.some((marker) => message.includes(marker))) {
      dislikesSkirt = true;
    }
    if (JEANS_DISLIKE_MARKERS.some((marker) => includesUnnegated(message, marker) || isStrongNegative(message) && message.includes('牛仔'))) {
      dislikesJeans = true;
      prefersJeans = false;
    } else if (JEANS_LIKE_MARKERS.some((marker) => includesUnnegated(message, marker))) {
      prefersJeans = true;
    }
    if (DRESS_PANTS_DISLIKE_MARKERS.some((marker) => message.includes(marker))) {
      dislikesDressPants = true;
      prefersDressPants = false;
    } else if (DRESS_PANTS_LIKE_MARKERS.some((marker) => includesUnnegated(message, marker))) {
      prefersDressPants = true;
    }
    if (WIDE_PANTS_DISLIKE_MARKERS.some((marker) => message.includes(marker))) {
      dislikesWidePants = true;
      prefersWidePants = false;
    } else if (WIDE_PANTS_LIKE_MARKERS.some((marker) => includesUnnegated(message, marker))) {
      prefersWidePants = true;
    }
    if (CARGO_DISLIKE_MARKERS.some((marker) => message.includes(marker))) {
      dislikesCargo = true;
    }
    if (
      hasDislikePolarity(message) &&
      /不喜歡褲|不喜歡穿褲|不要褲|不要穿褲|討厭褲|不穿褲|不想穿褲/.test(
        message.replace(/不要緊(?!身)/g, ''),
      ) &&
      !/牛仔|西褲|西裝褲|寬褲|工裝|運動褲|衛褲|皮褲|短褲|卡其|喇叭|緊身|內搭/.test(message)
    ) {
      dislikesPants = true;
    }
  }

  disliked.forEach((color) => {
    liked.delete(color);
    if (countColorDislikeMentions(userMessages, color) >= 2) {
      strongDisliked.add(color);
    }
  });

  // 偏好與不喜歡衝突時，以不喜歡為準
  dislikedFits.forEach((fit) => preferredFits.delete(fit));
  softAvoidFits.forEach((fit) => preferredFits.delete(fit));

  const bottomPref = detectBottomPreference(userMessages);
  const prefersSpecificPants = prefersJeans || prefersDressPants || prefersWidePants;
  const prefersPants =
    bottomPref === 'pants' || dislikesSkirt || prefersSpecificPants;
  // 已明確喜歡某褲型／褲裝時，不可再標成偏好裙裝（避免「褲子都可以／不要緊」誤判）
  const prefersSkirt =
    (bottomPref === 'skirt' || dislikesPants) &&
    !dislikesSkirt &&
    !prefersSpecificPants &&
    bottomPref !== 'pants';

  return {
    dislikedColors: Array.from(disliked),
    strongDislikedColors: Array.from(strongDisliked),
    likedColors: Array.from(liked),
    avoidedFitLevels: Array.from(dislikedFits),
    preferredFitLevels: Array.from(preferredFits),
    softAvoidFitLevels: Array.from(softAvoidFits),
    wantsFormal,
    wantsLessFormal,
    dislikesSkirt,
    dislikesJeans,
    dislikesDressPants,
    dislikesWidePants,
    dislikesCargo,
    dislikesPants,
    prefersJeans,
    prefersDressPants,
    prefersWidePants,
    prefersPants,
    prefersSkirt,
    matchedStyleKeywords: Array.from(matchedStyleKeywords),
    requestedUnavailableColors: detectUnavailableColorRequests(relevantMessages),
    requestedUnavailableBottoms: detectUnavailableBottomRequests(relevantMessages),
    likedColorFamily,
    dislikedColorFamily,
    avoidsTie,
    likesStripe,
    dislikesStripe,
  };
}

export function hasExplicitPreferences(preferences: ChatPreferences): boolean {
  return (
    preferences.dislikedColors.length > 0 ||
    preferences.strongDislikedColors.length > 0 ||
    preferences.likedColors.length > 0 ||
    preferences.avoidedFitLevels.length > 0 ||
    preferences.preferredFitLevels.length > 0 ||
    preferences.softAvoidFitLevels.length > 0 ||
    preferences.wantsFormal ||
    preferences.wantsLessFormal ||
    preferences.dislikesSkirt ||
    preferences.dislikesJeans ||
    preferences.dislikesDressPants ||
    preferences.dislikesWidePants ||
    preferences.dislikesCargo ||
    preferences.dislikesPants ||
    preferences.prefersJeans ||
    preferences.prefersDressPants ||
    preferences.prefersWidePants ||
    preferences.prefersPants ||
    preferences.prefersSkirt ||
    preferences.matchedStyleKeywords.length > 0 ||
    preferences.requestedUnavailableColors.length > 0 ||
    preferences.requestedUnavailableBottoms.length > 0 ||
    Boolean(preferences.likedColorFamily) ||
    Boolean(preferences.dislikedColorFamily) ||
    preferences.avoidsTie ||
    preferences.likesStripe ||
    preferences.dislikesStripe
  );
}

export function getOutfitColorKeys(outfitId: string): ColorKey[] {
  return [...getLookFeatures(outfitId).colors];
}

export function getOutfitFitLevel(outfitId: string): FitLevel {
  return getLookFeatures(outfitId).fit;
}

export function outfitConflictsWithPreferences(
  outfitId: string,
  preferences: ChatPreferences,
): boolean {
  const outfit = getOutfit(outfitId);
  if (!outfit) return false;

  // 明確不喜歡／強烈排斥的色系：最終選款一律硬排除（避免只扣分仍被選中）
  const excludedColors = Array.from(
    new Set([...preferences.strongDislikedColors, ...preferences.dislikedColors]),
  );
  if (excludedColors.length > 0) {
    const outfitColors = getOutfitColorKeys(outfitId);
    if (excludedColors.some((color) => outfitColors.includes(color))) {
      return true;
    }
  }

  // 版型：只硬排除 avoidedFitLevels（預設是 oversized，不會清空多數寬版商品）
  const fitLevel = getOutfitFitLevel(outfitId);
  if (preferences.avoidedFitLevels.includes(fitLevel)) {
    return true;
  }

  if ((preferences.dislikesSkirt || preferences.prefersPants) && outfitIsSkirt(outfitId)) {
    return true;
  }

  // 不喜歡褲子／想穿裙：有裙可選時排除褲裝
  if ((preferences.prefersSkirt || preferences.dislikesPants) && !outfitIsSkirt(outfitId)) {
    return true;
  }

  const bottomKind = getOutfitBottomKind(outfitId);
  if (preferences.dislikesJeans && bottomKind === 'jeans') {
    return true;
  }
  if (preferences.dislikesDressPants && bottomKind === 'dress_pants') {
    return true;
  }
  if (preferences.dislikesWidePants && bottomKind === 'wide_pants') {
    return true;
  }
  if (preferences.dislikesCargo && outfitNameHasCargo(outfitId)) {
    return true;
  }

  const features = getLookFeatures(outfitId);
  if (preferences.avoidsTie && features.tie) return true;
  if (preferences.dislikesStripe && features.pattern === 'stripe') return true;
  if (preferences.wantsFormal && features.formality === 'low') {
    return true;
  }

  return false;
}

export function scoreOutfitForPreferences(outfitId: string, preferences: ChatPreferences): number {
  const outfit = getOutfit(outfitId);
  if (!outfit) return -999;

  let score = 0;
  const features = getLookFeatures(outfitId);
  const outfitColors = features.colors;
  const fitLevel = features.fit;
  const text = `${outfit.outfitName} ${features.style.join(' ')}`;

  for (const liked of preferences.likedColors) {
    if (outfitColors.includes(liked)) score += 3;
  }

  for (const disliked of preferences.dislikedColors) {
    if (outfitColors.includes(disliked)) score -= 2;
  }

  for (const strong of preferences.strongDislikedColors) {
    if (outfitColors.includes(strong)) score -= 8;
  }

  if (preferences.preferredFitLevels.includes(fitLevel)) {
    score += 4;
  }

  // 想要較俐落：structured 最高，relaxed 可留，oversized 大扣
  if (preferences.preferredFitLevels.includes('structured')) {
    if (fitLevel === 'structured') score += 3;
    if (fitLevel === 'relaxed') score -= 1;
    if (fitLevel === 'oversized') score -= 5;
  }

  // 想要寬一點：relaxed / oversized 加分
  if (preferences.preferredFitLevels.includes('relaxed')) {
    if (fitLevel === 'relaxed') score += 2;
    if (fitLevel === 'oversized') score += 1;
  }

  if (preferences.avoidedFitLevels.includes(fitLevel)) {
    score -= 8;
  }

  if (preferences.softAvoidFitLevels.includes(fitLevel)) {
    score -= 3;
  }

  if (preferences.prefersPants && outfitIsPants(outfitId)) {
    score += 4;
  }

  if (preferences.prefersPants && outfitIsSkirt(outfitId)) {
    score -= 10;
  }

  if (preferences.prefersSkirt && outfitIsSkirt(outfitId)) {
    score += 5;
  }

  if (preferences.dislikesPants && outfitIsSkirt(outfitId)) {
    score += 5;
  }

  const bottomKind = getOutfitBottomKind(outfitId);
  if (preferences.prefersJeans && bottomKind === 'jeans') {
    score += 5;
  }
  if (preferences.prefersDressPants && bottomKind === 'dress_pants') {
    score += 5;
  }
  if (preferences.prefersWidePants && bottomKind === 'wide_pants' && !features.cargo) {
    score += 5;
  }
  // 喜歡工裝褲：不在評分池加分（僅記錄庫存沒有）
  if (preferences.dislikesJeans && bottomKind === 'jeans') {
    score -= 8;
  }
  if (preferences.dislikesDressPants && bottomKind === 'dress_pants') {
    score -= 8;
  }
  if (preferences.dislikesWidePants && bottomKind === 'wide_pants') {
    score -= 8;
  }
  if (preferences.dislikesCargo && outfitNameHasCargo(outfitId)) {
    score -= 8;
  }

  if (preferences.wantsFormal) {
    if (features.formality === 'high') score += 3;
    if (features.formality === 'mid') score += 1;
    if (features.formality === 'low') score -= 4;
  }
  if (preferences.wantsLessFormal) {
    if (features.formality === 'low') score += 3;
    if (features.formality === 'mid') score += 1;
    if (features.formality === 'high') score -= 2;
  }

  // colorFamily 只影響分數，不把 Look 移出 surprise candidate pool。
  if (preferences.likedColorFamily === 'dark') {
    if (features.colorFamily === 'dark') score += 4;
    if (features.colorFamily === 'mixed') score += 1;
    if (features.colorFamily === 'light') score -= 5;
  }
  if (preferences.likedColorFamily === 'light') {
    if (features.colorFamily === 'light') score += 4;
    if (features.colorFamily === 'mixed') score += 1;
    if (features.colorFamily === 'dark') score -= 5;
  }
  if (preferences.dislikedColorFamily === 'dark') {
    if (features.colorFamily === 'dark') score -= 4;
    if (features.colorFamily === 'mixed') score -= 1;
  }
  if (preferences.dislikedColorFamily === 'light') {
    if (features.colorFamily === 'light') score -= 4;
    if (features.colorFamily === 'mixed') score -= 1;
  }

  if (preferences.likesStripe && features.pattern === 'stripe') score += 3;
  if (preferences.avoidsTie && features.tie) score -= 8;

  for (const keyword of preferences.matchedStyleKeywords) {
    if (text.toLowerCase().includes(keyword.toLowerCase()) || features.style.some((tag) => tag.includes(keyword))) {
      score += 1;
    }
  }

  return score;
}

function outfitIsPants(outfitId: string): boolean {
  return !outfitIsSkirt(outfitId);
}

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export function selectSurpriseOutfitBPlus(params: {
  expectedOutfitBeforeAI: string;
  candidates: string[];
  preferences: ChatPreferences;
}): {
  finalOutfit: string;
  selectionMode: 'random' | 'preference_scored';
  chatPreferenceAdjusted: boolean;
} {
  const { expectedOutfitBeforeAI, preferences } = params;
  const pool = params.candidates.filter((id) => id !== expectedOutfitBeforeAI);

  if (pool.length === 0) {
    throw new Error('surprise 模式下沒有可用的推薦候選穿搭。');
  }

  if (!hasExplicitPreferences(preferences)) {
    return {
      finalOutfit: pickRandom(pool),
      selectionMode: 'random',
      chatPreferenceAdjusted: false,
    };
  }

  const nonConflicting = pool.filter((id) => !outfitConflictsWithPreferences(id, preferences));
  const workingPool = nonConflicting.length > 0 ? nonConflicting : pool;

  const ranked = [...workingPool].sort(
    (a, b) => scoreOutfitForPreferences(b, preferences) - scoreOutfitForPreferences(a, preferences),
  );

  const topScore = scoreOutfitForPreferences(ranked[0], preferences);
  const topTier = ranked.filter((id) => scoreOutfitForPreferences(id, preferences) === topScore);
  const picked = pickRandom(topTier);

  return {
    finalOutfit: picked,
    selectionMode: 'preference_scored',
    chatPreferenceAdjusted: nonConflicting.length > 0 && topTier.length < pool.length,
  };
}

export function extractPreferencesFromParticipant(
  participant: Pick<ParticipantData, 'chatLog'>,
): ChatPreferences {
  // 短答需結合上一則顧問問題；加扣分公式不變，只補齊可擷取的輸入。
  return extractChatPreferences(contextualizeUserMessagesForPreferences(participant.chatLog));
}

export function formatPreferencesSummary(preferences: ChatPreferences): string {
  const parts: string[] = [];

  if (preferences.requestedUnavailableColors.length > 0) {
    parts.push(`曾詢問庫存沒有的色系：${preferences.requestedUnavailableColors.join('、')}`);
  }
  if (preferences.requestedUnavailableBottoms.length > 0) {
    parts.push(
      `曾詢問庫存沒有的下裝：${preferences.requestedUnavailableBottoms.join('、')}`,
    );
  }
  if (preferences.strongDislikedColors.length > 0) {
    parts.push(`強烈不喜歡的色系：${preferences.strongDislikedColors.map(colorLabel).join('、')}`);
  }
  const softOnly = preferences.dislikedColors.filter(
    (color) => !preferences.strongDislikedColors.includes(color),
  );
  if (softOnly.length > 0) {
    parts.push(`較不喜歡的色系：${softOnly.map(colorLabel).join('、')}`);
  }
  if (preferences.likedColorFamily) {
    parts.push(`偏好色系家族：${preferences.likedColorFamily === 'dark' ? '深色' : '淺色'}`);
  }
  if (preferences.dislikedColorFamily) {
    parts.push(
      `較不喜歡色系家族：${preferences.dislikedColorFamily === 'dark' ? '深色' : '淺色'}`,
    );
  }
  if (preferences.likedColors.length > 0) {
    parts.push(`偏好的色系：${preferences.likedColors.map(colorLabel).join('、')}`);
  }
  if (preferences.preferredFitLevels.length > 0) {
    parts.push(`偏好版型：${preferences.preferredFitLevels.map(fitLevelLabel).join('、')}`);
  }
  if (preferences.avoidedFitLevels.length > 0) {
    parts.push(`想避開：${preferences.avoidedFitLevels.map(fitLevelLabel).join('、')}`);
  }
  if (preferences.softAvoidFitLevels.length > 0) {
    parts.push(`較不想要：${preferences.softAvoidFitLevels.map(fitLevelLabel).join('、')}`);
  }
  if (preferences.wantsFormal) {
    parts.push('希望正式、專業感');
  }
  if (preferences.wantsLessFormal) {
    parts.push('希望不要過度正式或過於專業');
  }
  if (preferences.prefersPants) {
    parts.push('偏好褲裝');
  }
  if ((preferences.prefersSkirt || preferences.dislikesPants) && !preferences.prefersPants) {
    parts.push('偏好裙裝／不太想穿褲');
  }
  if (preferences.dislikesSkirt) {
    parts.push('不要裙裝');
  }
  if (preferences.prefersJeans) {
    parts.push('偏好牛仔褲');
  }
  if (preferences.prefersDressPants) {
    parts.push('偏好西褲');
  }
  if (preferences.prefersWidePants) {
    parts.push('偏好寬褲');
  }
  if (preferences.dislikesJeans) {
    parts.push('不要牛仔褲');
  }
  if (preferences.dislikesDressPants) {
    parts.push('不要西褲');
  }
  if (preferences.dislikesWidePants) {
    parts.push('不要寬褲');
  }
  if (preferences.dislikesCargo) {
    parts.push('不要工裝風格');
  }
  if (preferences.matchedStyleKeywords.length > 0) {
    parts.push(`風格關鍵字：${preferences.matchedStyleKeywords.join('、')}`);
  }
  if (preferences.avoidsTie) {
    parts.push('不要領帶');
  }
  if (preferences.likesStripe) {
    parts.push('偏好條紋');
  }
  if (preferences.dislikesStripe) {
    parts.push('不要條紋');
  }

  return parts.join('；') || '（尚未明確表達偏好）';
}

export interface PreferenceSummaryBlock {
  title: string;
  body: string;
}

/**
 * 結果頁「使用者偏好摘要」：高／低擬人化語氣不同，資訊內容一致。
 */
export function buildAnthropomorphicPreferenceSummary(
  preferences: ChatPreferences,
  anthropomorphism: 'high' | 'low',
): PreferenceSummaryBlock | null {
  const items = buildPreferenceContentItems(preferences);
  if (items.length === 0) return null;

  if (anthropomorphism === 'high') {
    const joined = joinPreferencePhrases(
      items.map((item) => item.high),
      'high',
    );
    return {
      title: '依您剛才提到的偏好',
      body: `根據您剛才提到的偏好，我有記下您${joined}；接下來的推薦會以這些偏好作為參考。`,
    };
  }

  const joined = joinPreferencePhrases(
    items.map((item) => item.low),
    'low',
  );
  return {
    title: '使用者偏好摘要',
    body: `偏好整理結果：系統已辨識您的穿搭偏好為${joined}。後續推薦將依此作為參考。`,
  };
}

/** 同一組偏好事實；高／低組僅語氣不同、資訊對齊 */
function buildPreferenceContentItems(
  preferences: ChatPreferences,
): { high: string; low: string }[] {
  const items: { high: string; low: string }[] = [];

  if (preferences.likedColors.length > 0) {
    const colors = preferences.likedColors.map(colorLabel).join('、');
    items.push({ high: `偏好${colors}`, low: `偏好${colors}` });
  }

  const avoidedColors = Array.from(
    new Set([...preferences.strongDislikedColors, ...preferences.dislikedColors]),
  );
  if (avoidedColors.length > 0) {
    const colors = avoidedColors.map(colorLabel).join('、');
    items.push({ high: `不太想要${colors}`, low: `較不偏好${colors}` });
  }

  if (preferences.requestedUnavailableColors.length > 0) {
    const colors = preferences.requestedUnavailableColors.join('、');
    items.push({
      high: `提到過目前沒有的${colors}`,
      low: `提及庫存無${colors}`,
    });
  }

  if (preferences.requestedUnavailableBottoms.length > 0) {
    const bottoms = preferences.requestedUnavailableBottoms.join('、');
    items.push({
      high: `提到過目前沒有的${bottoms}`,
      low: `提及庫存無${bottoms}`,
    });
  }

  if (preferences.preferredFitLevels.length > 0) {
    const fits = preferences.preferredFitLevels.map(fitLevelLabel).join('、');
    items.push({ high: `偏好${fits}`, low: `偏好${fits}` });
  }

  if (preferences.avoidedFitLevels.length > 0) {
    const fits = preferences.avoidedFitLevels.map(fitLevelLabel).join('、');
    items.push({ high: `想避開${fits}`, low: `較不偏好${fits}` });
  }

  if (preferences.softAvoidFitLevels.length > 0) {
    const fits = preferences.softAvoidFitLevels.map(fitLevelLabel).join('、');
    items.push({ high: `較不想要${fits}`, low: `次要避開${fits}` });
  }

  if (preferences.wantsFormal) {
    items.push({ high: '希望偏正式專業', low: '偏好正式專業感' });
  }
  if (preferences.wantsLessFormal) {
    items.push({ high: '希望不要過度正式或拘謹', low: '偏好較低的正式程度' });
  }

  if (preferences.prefersJeans) {
    items.push({ high: '比較喜歡牛仔褲', low: '偏好牛仔褲' });
  }
  if (preferences.prefersDressPants) {
    items.push({ high: '比較喜歡西褲', low: '偏好西褲' });
  }
  if (preferences.prefersWidePants) {
    items.push({ high: '比較喜歡寬褲', low: '偏好寬褲' });
  }

  if (preferences.dislikesJeans) {
    items.push({ high: '不太想要牛仔褲', low: '較不偏好牛仔褲' });
  }
  if (preferences.dislikesDressPants) {
    items.push({ high: '不太想要西褲', low: '較不偏好西褲' });
  }
  if (preferences.dislikesWidePants) {
    items.push({ high: '不太想要寬褲', low: '較不偏好寬褲' });
  }
  if (preferences.dislikesCargo) {
    items.push({ high: '不太想要工裝風格', low: '較不偏好工裝風格' });
  }

  if (preferences.dislikesSkirt) {
    items.push({ high: '不太想穿裙裝', low: '較不偏好裙裝' });
  }

  if ((preferences.prefersSkirt || preferences.dislikesPants) && !preferences.prefersPants) {
    items.push({
      high: '比較喜歡裙裝、不太想穿褲子',
      low: '偏好裙裝、較不偏好褲裝',
    });
  } else if (
    preferences.prefersPants &&
    !preferences.prefersJeans &&
    !preferences.prefersDressPants &&
    !preferences.prefersWidePants
  ) {
    items.push({ high: '比較喜歡褲裝', low: '偏好褲裝' });
  }

  if (preferences.matchedStyleKeywords.length > 0) {
    const styles = preferences.matchedStyleKeywords.slice(0, 3).join('、');
    items.push({ high: `風格偏向${styles}`, low: `風格偏好${styles}` });
  }

  return items;
}

function joinPreferencePhrases(phrases: string[], tone: 'high' | 'low'): string {
  if (phrases.length === 0) return '';
  if (phrases.length === 1) return phrases[0];
  if (tone === 'high') {
    const rest = phrases.slice(1).map(stripLeadingConnector);
    // 兩項且第二項偏「比較／偏好／不太」時用「也」銜接，其餘用頓號維持簡潔
    if (rest.length === 1 && /^(比較|偏好|不太|希望)/.test(rest[0])) {
      return `${phrases[0]}，也${rest[0]}`;
    }
    return [phrases[0], ...rest].join('、');
  }
  return phrases.join('、');
}

function stripLeadingConnector(phrase: string): string {
  return phrase.replace(/^(也|並|且)/, '');
}

export function finalOutfitConflictsWithSoftPreferences(
  outfitId: string,
  preferences: ChatPreferences,
): { hasConflict: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const outfitColors = getOutfitColorKeys(outfitId);
  const fitLevel = getOutfitFitLevel(outfitId);

  for (const color of preferences.strongDislikedColors) {
    if (outfitColors.includes(color)) {
      reasons.push(`含您明確不喜歡的${colorLabel(color)}元素`);
    }
  }

  for (const color of preferences.dislikedColors) {
    if (!preferences.strongDislikedColors.includes(color) && outfitColors.includes(color)) {
      reasons.push(`含您較不喜歡的${colorLabel(color)}元素`);
    }
  }

  if (preferences.prefersPants && outfitIsSkirt(outfitId)) {
    reasons.push('您偏好褲裝，而本套為裙裝');
  }

  if ((preferences.prefersSkirt || preferences.dislikesPants) && !outfitIsSkirt(outfitId)) {
    reasons.push('您較想穿裙裝，而本套為褲裝');
  }

  const bottomKind = getOutfitBottomKind(outfitId);
  if (preferences.dislikesJeans && bottomKind === 'jeans') {
    reasons.push('本套含牛仔褲，與您提到的偏好不同');
  }
  if (preferences.dislikesDressPants && bottomKind === 'dress_pants') {
    reasons.push('本套為西褲，與您提到的偏好不同');
  }
  if (preferences.dislikesWidePants && bottomKind === 'wide_pants') {
    reasons.push('本套為寬褲，與您提到的偏好不同');
  }
  if (preferences.dislikesCargo && outfitNameHasCargo(outfitId)) {
    reasons.push('本套帶有工裝風格，與您提到的偏好不同');
  }

  if (preferences.avoidedFitLevels.includes(fitLevel)) {
    reasons.push(`版型偏${fitLevelLabel(fitLevel)}，與您提到的偏好不同`);
  }

  if (preferences.softAvoidFitLevels.includes(fitLevel)) {
    reasons.push(`版型偏${fitLevelLabel(fitLevel)}，與您較不想要的方向接近`);
  }

  if (preferences.requestedUnavailableColors.length > 0) {
    reasons.push(`網站沒有您詢問的${preferences.requestedUnavailableColors.join('、')}單品`);
  }

  return { hasConflict: reasons.length > 0, reasons };
}

/** 回扣使用者說過的喜歡／不喜歡，產生「有被記住」的短句 */
export function buildPreferenceMemoryLine(
  preferences: ChatPreferences,
  finalOutfitId?: string,
): string {
  if (!hasExplicitPreferences(preferences)) return '';

  const bits: string[] = [];
  if (preferences.likedColors.length > 0) {
    bits.push(`喜歡${preferences.likedColors.map(colorLabel).join('、')}`);
  }
  const avoided = Array.from(
    new Set([...preferences.strongDislikedColors, ...preferences.dislikedColors]),
  );
  if (avoided.length > 0) {
    bits.push(`不太想要${avoided.map(colorLabel).join('、')}`);
  }
  if (preferences.preferredFitLevels.length > 0) {
    bits.push(`偏好${preferences.preferredFitLevels.map(fitLevelLabel).join('、')}`);
  }
  if (preferences.avoidedFitLevels.length > 0) {
    bits.push(`不太想要${preferences.avoidedFitLevels.map(fitLevelLabel).join('、')}`);
  }
  if (preferences.softAvoidFitLevels.length > 0) {
    bits.push(`較不想要${preferences.softAvoidFitLevels.map(fitLevelLabel).join('、')}`);
  }
  if (preferences.prefersPants) bits.push('偏好褲裝');
  if ((preferences.prefersSkirt || preferences.dislikesPants) && !preferences.prefersPants) {
    bits.push('偏好裙裝');
  }
  if (preferences.prefersJeans) bits.push('喜歡牛仔褲');
  if (preferences.prefersDressPants) bits.push('喜歡西褲');
  if (preferences.prefersWidePants) bits.push('喜歡寬褲');
  if (preferences.dislikesJeans) bits.push('不太想要牛仔褲');
  if (preferences.dislikesDressPants) bits.push('不太想要西褲');
  if (preferences.dislikesWidePants) bits.push('不太想要寬褲');
  if (preferences.dislikesCargo) bits.push('不太想要工裝風格');
  if (preferences.requestedUnavailableBottoms.length > 0) {
    bits.push(`想過${preferences.requestedUnavailableBottoms.join('、')}（網站沒有）`);
  }
  if (preferences.matchedStyleKeywords.length > 0) {
    bits.push(`提到${preferences.matchedStyleKeywords.slice(0, 2).join('、')}風格`);
  }

  if (bits.length === 0) return '';

  const outfitColors = finalOutfitId ? getOutfitColorKeys(finalOutfitId) : [];
  const fitLevel = finalOutfitId ? getOutfitFitLevel(finalOutfitId) : null;
  const avoidedHere = avoided.filter((color) => outfitColors.includes(color));
  const fitConflict =
    fitLevel &&
    (preferences.avoidedFitLevels.includes(fitLevel) ||
      preferences.softAvoidFitLevels.includes(fitLevel));

  if (avoidedHere.length > 0 || fitConflict) {
    const conflictBits = [
      ...avoidedHere.map(colorLabel),
      ...(fitConflict && fitLevel ? [fitLevelLabel(fitLevel)] : []),
    ];
    return `因為您先前提到${bits.join('、')}，我仍依面試需求說明以下搭配，並坦白這套仍帶有${conflictBits.join('、')}。`;
  }

  return `因為您先前提到${bits.join('、')}，所以這次的推薦有把這些偏好一併納入考量。`;
}
