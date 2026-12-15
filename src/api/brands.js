import { supabase } from "@/lib/supabase"

// Моделі для вибору у візиті:
//  is_active = false — модель недоступна (не завантажується);
//  old_model = true  — устаріла модель: доступна, але в кінці списку (бліда й перекреслена в UI).
const sortActualFirst = (list) =>
  [...list].sort((a, b) =>
    (a.old_model === true) - (b.old_model === true) || a.name.localeCompare(b.name, "uk")
  )

export async function getHighfoamBrands() {
  const { data, error } = await supabase
    .from("brands")
    .select("id, name, old_model")
    .eq("is_highfoam", true)
    .eq("is_active", true)
    .order("name", { ascending: true })

  if (error) {
    console.error("getHighfoamBrands error:", error)
    return []
  }
  return sortActualFirst(data || [])
}

export async function getPrivateLabelBrands(orgId) {
  if (!orgId) return []
  
  const { data, error } = await supabase
    .from("brands")
    .select("id, name, old_model")
    .eq("is_pm", true)
    .eq("pm_org_id", orgId)
    .eq("is_active", true)
    .order("name", { ascending: true })

  if (error) {
    console.error("getPrivateLabelBrands error:", error)
    return []
  }
  return sortActualFirst(data || [])
}
