import { type SupabaseClient } from "@supabase/supabase-js"
import {
  type CatalogSubTopic,
  type CatalogTopicWithSubTopics,
} from "@/domain/topic-catalog/topic-catalog.types"

// Busca os tópicos (com subtópicos) de uma disciplina do catálogo
export async function getCatalogTopicsByDiscipline(
  supabase: SupabaseClient,
  disciplineId: string
): Promise<CatalogTopicWithSubTopics[]> {
  const { data, error } = await supabase
    .from("topics")
    .select(`
      id,
      discipline_id,
      name,
      created_at,
      subtopics ( id, topic_id, name, created_at )
    `)
    .eq("discipline_id", disciplineId)
    .order("name")

  if (error) {
    console.error("Error fetching catalog topics:", error)
    return []
  }

  type RawRow = {
    id: string
    discipline_id: string
    name: string
    created_at: string
    subtopics: CatalogSubTopic[] | null
  }

  return (data as unknown as RawRow[]).map((row) => ({
    id: row.id,
    discipline_id: row.discipline_id,
    name: row.name,
    created_at: row.created_at,
    subtopics: row.subtopics ?? [],
  }))
}
