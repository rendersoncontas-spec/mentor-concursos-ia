import { describe, it } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

import {
  filterReviewQueue,
  newReviewCount,
  reviewDueBucketLabel,
  reviewQueueSummaryText,
} from "@/application/review-engine/review-queue"

/**
 * Fase 3D (item 8) — Revisões: cartão "Novas" coerente com item Novo
 * atrasado e vencida rotulada atrasada, não "hoje".
 */
describe("Fase 3D — contagem Novas/vencidas coerente", () => {
  it("Novas inclui a nunca revisada atrasada (newDueNow)", () => {
    // Cenário do achado: 1 item Novo vencido em 23/12, nenhuma nova de hoje.
    assert.equal(newReviewCount({ newItems: 0, newDueNow: 1 }), 1)
    assert.equal(newReviewCount({ newItems: 2, newDueNow: 5 }), 5)
    // Resposta antiga sem o campo: cai nas novas de hoje, sem inventar.
    assert.equal(newReviewCount({ newItems: 2 }), 2)
  })

  it("item Novo vencido em 23/12 é rotulado Atrasada, não hoje/nova", () => {
    const item = { dueAt: "2026-12-23T12:00:00.000Z", reps: 0 }
    assert.equal(reviewDueBucketLabel(item, "2026-12-25"), "Atrasada")
    assert.equal(
      reviewDueBucketLabel({ dueAt: "2026-12-25T12:00:00.000Z", reps: 0 }, "2026-12-25"),
      "Nova",
    )
    assert.equal(
      reviewDueBucketLabel({ dueAt: "2026-12-25T12:00:00.000Z", reps: 3 }, "2026-12-25"),
      "Para hoje",
    )
    // Filtro "hoje" não puxa a atrasada.
    const filtered = filterReviewQueue(
      [{ id: "a", ...item }],
      "hoje",
      "2026-12-25",
      "2027-01-01",
    )
    assert.deepEqual(filtered, [])
  })

  it("resumo diz atrasada/agora, nunca 'para revisar hoje' com vencidas", () => {
    assert.equal(
      reviewQueueSummaryText({ dueTotal: 3, overdue: 2, nextDueLabel: null }),
      "3 itens para revisar agora, 2 atrasadas.",
    )
    assert.equal(
      reviewQueueSummaryText({ dueTotal: 1, overdue: 1, nextDueLabel: null }),
      "1 item para revisar agora, 1 atrasada.",
    )
    assert.equal(
      reviewQueueSummaryText({ dueTotal: 2, overdue: 0, nextDueLabel: null }),
      "2 itens para revisar hoje.",
    )
    assert.equal(
      reviewQueueSummaryText({ dueTotal: 0, overdue: 0, nextDueLabel: "27 de dez." }),
      "Nada para hoje. Próxima revisão: 27 de dez..",
    )
  })

  it("repositório conta newDueNow e a tela usa os helpers", () => {
    const repo = fs.readFileSync(
      path.join(process.cwd(), "src/application/review-engine/review.repository.ts"),
      "utf-8",
    )
    assert.ok(repo.includes("newDueNow"), "contagem das nunca revisadas até hoje")
    assert.ok(repo.includes('.lte("next_review_at", dayEndIso).eq("review_count", 0)'))
    const view = fs.readFileSync(
      path.join(process.cwd(), "src/features/reviews/components/reviews-view.tsx"),
      "utf-8",
    )
    assert.ok(view.includes("value={newReviewCount(counts)}"))
    assert.ok(view.includes("bucketLabel={reviewDueBucketLabel(item, todayKey)}"))
    assert.ok(view.includes("reviewQueueSummaryText({"))
    // Total da fila continua a soma dos grupos disjuntos (sem dupla contagem).
    assert.ok(view.includes("counts.overdue + counts.today + counts.newItems"))
  })
})
