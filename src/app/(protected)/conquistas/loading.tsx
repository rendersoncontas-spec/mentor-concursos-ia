import { Skeleton } from "@/components/ui/skeleton"

export default function ConquistasLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando conquistas">
      <div className="border-b border-border px-4 py-5 md:px-8">
        <div className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        </div>
      </div>
      <div className="flex-1 page-container py-5 space-y-4">
        <Skeleton className="h-24 w-full rounded-lg" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  )
}
