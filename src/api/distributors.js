import { supabase } from "@/lib/supabase"

// Дистриб'ютори — організації з orgs.is_distributor = true (позначаються вручну в БД)
export async function searchDistributors(query) {
  let q = supabase
    .from("orgs")
    .select("id, name, org_code")
    .eq("is_distributor", true)
    .order("name", { ascending: true })
    .limit(20)

  if (query && query.length > 0) {
    q = q.ilike("name", `%${query}%`)
  }

  const { data, error } = await q

  if (error) {
    console.error("searchDistributors error:", error)
    return []
  }

  return data || []
}
