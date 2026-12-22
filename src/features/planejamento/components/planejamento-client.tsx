"use client"

import { type CycleOverviewData } from "@/domain/study-plan/study-plan.types"
import { PlanningView } from "@/features/planejamento/components/planning-view"

interface PlanejamentoClientProps {
  initialData: CycleOverviewData | null
  initialOpenCreate?: boolean
}

export function PlanejamentoClient({ initialData, initialOpenCreate = false }: PlanejamentoClientProps) {
  return <PlanningView initialData={initialData} initialOpenCreate={initialOpenCreate} />
}
