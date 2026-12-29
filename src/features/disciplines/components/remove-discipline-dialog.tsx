"use client"

import { Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { pluralWord } from "@/lib/plural"

export interface RemoveDisciplineDialogProps {
  open: boolean
  disciplineName: string
  /** Nome do concurso do vínculo, quando conhecido. */
  targetName?: string | null
  topicsTotal?: number
  topicsStudied?: number
  isRemoving?: boolean
  onCancel: () => void
  onConfirm: () => void
}

/**
 * A2 (item 6, Disciplinas) — confirmação de exclusão, no padrão do
 * Histórico. Diz a verdade do que o código faz hoje:
 * - apaga SÓ o vínculo da disciplina com este concurso (nome/cor/status
 *   personalizados desse vínculo se perdem);
 * - tópicos e progresso salvos deste concurso NÃO são apagados por esta
 *   ação e podem reaparecer se a disciplina for adicionada de novo aqui;
 * - histórico de sessões e questões é preservado e continua contando no
 *   histórico global da disciplina;
 * - outros concursos não são afetados.
 */
export function RemoveDisciplineDialog({
  open,
  disciplineName,
  targetName,
  topicsTotal,
  topicsStudied,
  isRemoving = false,
  onCancel,
  onConfirm,
}: RemoveDisciplineDialogProps) {
  const hasTopics = typeof topicsTotal === "number" && topicsTotal > 0
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isRemoving) onCancel()
      }}
    >
      <DialogContent className="p-4 sm:p-6 max-w-md">
        <DialogHeader>
          <DialogTitle>Excluir disciplina deste concurso?</DialogTitle>
          <DialogDescription>
            {`"${disciplineName}" sai da lista ${targetName ? `de ${targetName}` : "do concurso ativo"}. `}
            Só o vínculo com este concurso é apagado, junto com o nome, a cor e o status
            personalizados dele. Outros concursos não são afetados.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>
            {hasTopics
              ? `Os ${topicsTotal} ${pluralWord(topicsTotal, "tópico", "tópicos")} deste concurso${
                  typeof topicsStudied === "number"
                    ? ` (${topicsStudied} ${pluralWord(topicsStudied, "concluído", "concluídos")})`
                    : ""
                } e o progresso salvo não são apagados agora e podem reaparecer se você adicionar a disciplina de novo neste concurso.`
              : "Tópicos e progresso salvos deste concurso não são apagados agora e podem reaparecer se você adicionar a disciplina de novo neste concurso."}
          </p>
          <p>
            O histórico de sessões e questões é preservado e continua contando no histórico
            global da disciplina.
          </p>
          <p>Esta ação não pode ser desfeita.</p>
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={isRemoving} onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" disabled={isRemoving} onClick={onConfirm}>
            {isRemoving ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                Excluindo...
              </>
            ) : (
              "Excluir disciplina"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
