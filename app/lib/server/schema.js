// True when a table, column, or function from a newer migration isn't in the database yet.
export const isMissingSchema = (error) => /schema cache|does not exist|could not find/i.test(error?.message || "");

export const UPDATE_NEEDED = "This needs the 2026-12-15 database update (docs/run-in-supabase-2026-12-15.sql).";

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export function requireUuid(value, message) {
  if (!uuidPattern.test(String(value || ""))) throw badRequest(message);
  return value;
}
