import "server-only";
import { AppError, ExternalServiceError } from "@/lib/errors";

// Agent tools never throw into the stream (Technical Design section 7). A failure becomes
// { ok: false, reason, retryable } so the agent can explain it and choose a next step.

export type ToolResult<T> = ({ ok: true } & T) | { ok: false; reason: string; message: string; retryable: boolean };

export async function runTool<T extends object>(name: string, run: () => Promise<T>): Promise<ToolResult<T>> {
  try {
    return { ok: true, ...(await run()) };
  } catch (error) {
    const appError = error instanceof AppError ? error : null;
    console.error(`[tool ${name}]`, error);
    return {
      ok: false,
      reason: error instanceof ExternalServiceError ? error.reason : (appError?.name ?? "internal_error"),
      message: appError?.message ?? "Something went wrong on our side.",
      retryable: appError?.retryable ?? false,
    };
  }
}
