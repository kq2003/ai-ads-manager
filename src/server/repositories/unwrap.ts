import "server-only";

// supabase-js returns { data, error } instead of throwing. Repositories unwrap it once, here, so a
// database error surfaces as a thrown Error the API layer logs and translates.

type Result<T> = { data: T | null; error: { message: string; code?: string } | null };

function toError(error: { message: string; code?: string }): Error {
  const e = new Error(`Database error: ${error.message}`) as Error & { code?: string };
  e.code = error.code;
  return e;
}

/** For queries that must return data (insert/update with .select(), lists). */
export function unwrap<T>(result: Result<T>): T {
  if (result.error) throw toError(result.error);
  if (result.data === null) throw new Error("Database error: no data returned");
  return result.data;
}

/** For .maybeSingle(), where "no row" is a valid answer. */
export function unwrapMaybe<T>(result: Result<T>): T | null {
  if (result.error) throw toError(result.error);
  return result.data;
}
