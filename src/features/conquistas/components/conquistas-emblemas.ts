import type { CSSProperties } from "react"

import type {
  AchievementDefinition,
  AchievementRarity,
} from "@/domain/achievements/achievements.types"

/**
 * Emblema próprio de cada conquista: símbolo + valor gravado, sobreposto no
 * centro da medalha realista da raridade. É o que diferencia conquistas da
 * mesma raridade sem precisar ler o texto do card — ex.: chama "3d" e chama
 * "7d" são duas medalhas de bronze distintas; relógio "10h" e "50h" também.
 *
 * O símbolo parte do iconName/tema da conquista; quando duas conquistas
 * teriam o mesmo símbolo e o mesmo valor (ex.: primeira revisão × 1 revisão),
 * uma delas ganha símbolo variante (History × RotateCcw). O par
 * (símbolo, valor gravado) é único nas 70 conquistas — teste garante.
 */
export interface AchievementEmblem {
  /** Nome do ícone Lucide renderizado no centro da medalha. */
  iconName: string
  /** Valor gravado sob o símbolo: "7d", "100h", "90%", "25 mil"… */
  engraving: string
}

export const ACHIEVEMENT_EMBLEMS: Record<string, AchievementEmblem> = {
  // 1. Primeira conquista
  FIRST_ACCOUNT: { iconName: "UserCheck", engraving: "1ª" },
  FIRST_ONBOARDING: { iconName: "Compass", engraving: "1ª" },
  FIRST_PLAN: { iconName: "CalendarDays", engraving: "1º" },
  FIRST_SESSION: { iconName: "Play", engraving: "1ª" },
  FIRST_QUESTION: { iconName: "CheckCircle2", engraving: "1ª" },
  FIRST_REVIEW: { iconName: "History", engraving: "1ª" },
  // 2. Constância
  STREAK_3_DAYS: { iconName: "Flame", engraving: "3d" },
  STREAK_7_DAYS: { iconName: "Flame", engraving: "7d" },
  STREAK_14_DAYS: { iconName: "ShieldCheck", engraving: "14d" },
  STREAK_30_DAYS: { iconName: "ShieldCheck", engraving: "30d" },
  STREAK_90_DAYS: { iconName: "Award", engraving: "90d" },
  STREAK_180_DAYS: { iconName: "Award", engraving: "180d" },
  STREAK_365_DAYS: { iconName: "Trophy", engraving: "365d" },
  // 3. Volume de estudo
  HOURS_10: { iconName: "Clock", engraving: "10h" },
  HOURS_50: { iconName: "Clock", engraving: "50h" },
  HOURS_100: { iconName: "Clock", engraving: "100h" },
  HOURS_250: { iconName: "Hourglass", engraving: "250h" },
  HOURS_500: { iconName: "Hourglass", engraving: "500h" },
  HOURS_750: { iconName: "Hourglass", engraving: "750h" },
  HOURS_1000: { iconName: "Medal", engraving: "1000h" },
  HOURS_2000: { iconName: "Medal", engraving: "2000h" },
  HOURS_3000: { iconName: "Trophy", engraving: "3000h" },
  HOURS_5000: { iconName: "Trophy", engraving: "5000h" },
  // 4. Questões
  QUESTIONS_1: { iconName: "CheckSquare", engraving: "1" },
  QUESTIONS_50: { iconName: "ListChecks", engraving: "50" },
  QUESTIONS_250: { iconName: "ListChecks", engraving: "250" },
  QUESTIONS_500: { iconName: "ListChecks", engraving: "500" },
  QUESTIONS_1000: { iconName: "Layers", engraving: "1 mil" },
  QUESTIONS_2500: { iconName: "Layers", engraving: "2500" },
  QUESTIONS_5000: { iconName: "Medal", engraving: "5000" },
  QUESTIONS_10000: { iconName: "Trophy", engraving: "10 mil" },
  QUESTIONS_25000: { iconName: "Trophy", engraving: "25 mil" },
  // 5. Desempenho em questões
  ACCURACY_70: { iconName: "TrendingUp", engraving: "70%" },
  ACCURACY_80: { iconName: "TrendingUp", engraving: "80%" },
  ACCURACY_85: { iconName: "Award", engraving: "85%" },
  ACCURACY_90: { iconName: "Medal", engraving: "90%" },
  ACCURACY_95: { iconName: "Trophy", engraving: "95%" },
  // 6. Revisões
  REVIEWS_1: { iconName: "RotateCcw", engraving: "1" },
  REVIEWS_10: { iconName: "RotateCcw", engraving: "10" },
  REVIEWS_50: { iconName: "RotateCcw", engraving: "50" },
  REVIEWS_100: { iconName: "BrainCircuit", engraving: "100" },
  REVIEWS_250: { iconName: "BrainCircuit", engraving: "250" },
  REVIEWS_500: { iconName: "Award", engraving: "500" },
  REVIEWS_1000: { iconName: "Trophy", engraving: "1 mil" },
  // 7. Simulados
  SIMULADOS_1: { iconName: "ClipboardCheck", engraving: "1" },
  SIMULADOS_5: { iconName: "ClipboardCheck", engraving: "5" },
  SIMULADOS_10: { iconName: "Target", engraving: "10" },
  SIMULADOS_25: { iconName: "Target", engraving: "25" },
  SIMULADOS_50: { iconName: "Award", engraving: "50" },
  SIMULADOS_100: { iconName: "Trophy", engraving: "100" },
  // 8. Planejamento e aderência
  PLAN_CREATED: { iconName: "CalendarPlus", engraving: "1º" },
  PLAN_DAY_DONE: { iconName: "CalendarCheck", engraving: "1d" },
  PLAN_WEEK_DONE: { iconName: "CalendarRange", engraving: "1 sem" },
  PLAN_ADHERENCE_80: { iconName: "CheckCircle2", engraving: "80%" },
  PLAN_ADHERENCE_90: { iconName: "Award", engraving: "90%" },
  PLAN_MASTER_4_WEEKS: { iconName: "Trophy", engraving: "4 sem" },
  REPLAN_FAST_RECOVERY: { iconName: "Sparkles", engraving: "1ª" },
  REPLAN_ROUTE_TURN: { iconName: "Route", engraving: "1ª" },
  // 9. Cobertura do edital
  COVERAGE_FIRST_TOPIC: { iconName: "BookOpen", engraving: "1º" },
  COVERAGE_25_PCT: { iconName: "Layers", engraving: "25%" },
  COVERAGE_50_PCT: { iconName: "Layers", engraving: "50%" },
  COVERAGE_75_PCT: { iconName: "Award", engraving: "75%" },
  COVERAGE_90_PCT: { iconName: "BookMarked", engraving: "90%" },
  COVERAGE_100_PCT: { iconName: "Trophy", engraving: "100%" },
  // 10. Alta performance e horários
  TIME_MORNING: { iconName: "Sun", engraving: "5x" },
  TIME_AFTERNOON: { iconName: "Sunset", engraving: "5x" },
  TIME_NIGHT: { iconName: "Moon", engraving: "5x" },
  DISCIPLINE_STRONG_POINT: { iconName: "ShieldCheck", engraving: "85%" },
  DISCIPLINE_SPECIALIST: { iconName: "Crosshair", engraving: "90%" },
  PERFORMANCE_APPROVAL_RANGE: { iconName: "Trophy", engraving: "90%" },
}

/** Emblema da conquista; conquista nova sem entrada cai no ícone dela. */
export function getAchievementEmblem(def: AchievementDefinition): AchievementEmblem {
  return ACHIEVEMENT_EMBLEMS[def.id] ?? { iconName: def.iconName, engraving: "" }
}

/**
 * Metal do medalhão central por raridade: gradiente radial escuro (contraste
 * sobre a estrela da medalha) com símbolo claro e relevo por sombra interna
 * e externa — bronze, prata, ouro e platina acompanhando a medalha.
 */
export const RARITY_EMBLEM_STYLES: Record<AchievementRarity, CSSProperties> = {
  comum: {
    background: "radial-gradient(circle at 35% 30%, #a06a35 0%, #6f421c 55%, #472a10 100%)",
    color: "#ffe3b3",
    borderColor: "rgba(255, 227, 179, 0.55)",
    boxShadow:
      "inset 0 1px 2px rgba(255,255,255,0.45), inset 0 -3px 6px rgba(0,0,0,0.45), 0 2px 5px rgba(0,0,0,0.35)",
  },
  rara: {
    background: "radial-gradient(circle at 35% 30%, #8b98a8 0%, #5b6774 55%, #39434e 100%)",
    color: "#f4f8fc",
    borderColor: "rgba(244, 248, 252, 0.6)",
    boxShadow:
      "inset 0 1px 2px rgba(255,255,255,0.55), inset 0 -3px 6px rgba(0,0,0,0.4), 0 2px 5px rgba(0,0,0,0.35)",
  },
  epica: {
    background: "radial-gradient(circle at 35% 30%, #c9962e 0%, #8a5f10 55%, #5c3f08 100%)",
    color: "#fff3c4",
    borderColor: "rgba(255, 243, 196, 0.6)",
    boxShadow:
      "inset 0 1px 2px rgba(255,255,255,0.5), inset 0 -3px 6px rgba(0,0,0,0.45), 0 2px 5px rgba(0,0,0,0.35)",
  },
  lendaria: {
    background: "radial-gradient(circle at 35% 30%, #7d8ea3 0%, #475569 55%, #2b3644 100%)",
    color: "#e8f4ff",
    borderColor: "rgba(186, 230, 253, 0.7)",
    boxShadow:
      "inset 0 1px 2px rgba(255,255,255,0.6), inset 0 -3px 6px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.4)",
  },
}
