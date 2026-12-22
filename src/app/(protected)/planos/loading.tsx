import { Skeleton } from "@/components/ui/skeleton"

export default function PlanosLoading() {
  return (
    <div className="flex flex-col min-h-full" role="status" aria-label="Carregando planos de estudo">
      <div className="border-b border-border px-4 py-5 md:px-8">
        <div className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-lg" />
          <div className="space-y-2">
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        </div>
      </div>
      <div className="flex-1 page-container py-5 space-y-4">
        <Skeleton className="h-40 w-full rounded-lg" />
        <Skeleton className="h-6 w-56" />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full rounded-lg" />
        ))}
      </div>
    </div>
  )
}
