import { supabaseRest } from "./auth.js";

// Shared evaluations of other members: only the public columns (public_report and its
// signature), never the private full report. Uses coval_public_evaluations from the
// 202612090001_coval_private_reports migration; until that migration is run, falls back to
// reading the public columns from the table directly (the old policy still allows it then).
export async function readSharedEvaluationRows(user, { member = null, limit = 30 } = {}) {
  if (!user.token) return [];
  try {
    const rows = await supabaseRest(user, "rpc/coval_public_evaluations", {
      method: "POST",
      body: JSON.stringify({ member, max_rows: limit }),
    });
    return rows || [];
  } catch (error) {
    if (!/coval_public_evaluations|could not find the function/i.test(error.message || "")) throw error;
    const filter = member ? `&user_id=eq.${encodeURIComponent(member)}` : "";
    const rows = await supabaseRest(user, `coval_code_evaluations?select=user_id,public_report,public_signature,github_login,updated_at&is_public=eq.true${filter}&order=updated_at.desc&limit=${limit}`);
    return rows || [];
  }
}
