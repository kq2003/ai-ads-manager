import "server-only";
import { generateText, Output, type ModelMessage } from "ai";
import type { z } from "zod";
import { ExternalServiceError } from "@/lib/errors";

// AI Gateway: the text model (agent, ad copy, brand voice) and the image model, by model id string.
// Swapping a model is a change here only (Product & UX Design section 7, "how it grows").

export const TEXT_MODEL = "anthropic/claude-sonnet-5.5";
// MVP baseline (Technical Design section 5): the setup probe T6 proved. T7 may change it.
export const IMAGE_MODEL = "google/gemini-3.1-flash-image";

const IMAGE_TIMEOUT_MS = 90_000;

/** One structured LLM call: the answer is checked against `schema`, with one retry on failure. */
export async function generateStructured<T>(args: {
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  model?: string;
}): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { output } = await generateText({
        model: args.model ?? TEXT_MODEL,
        system: args.system,
        prompt: args.prompt,
        output: Output.object({ schema: args.schema }),
      });
      return output as T;
    } catch (error) {
      lastError = error;
    }
  }
  throw new ExternalServiceError(
    "gateway",
    "structured_output_failed",
    `The model didn't return valid output: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    true,
  );
}

/**
 * Generates one 9:16 image from reference images (the product photo first, then an optional guide
 * image) and a prompt. Returns the raw image bytes; cropping and text happen in the render step.
 */
export async function generateSceneImage(args: {
  images: Buffer[];
  prompt: string;
  model?: string;
}): Promise<{ bytes: Buffer; mediaType: string; model: string }> {
  const model = args.model ?? IMAGE_MODEL;
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        ...args.images.map((data) => ({ type: "file" as const, data, mediaType: "image/png" })),
        { type: "text" as const, text: args.prompt },
      ],
    },
  ];
  try {
    const response = await generateText({
      model,
      messages,
      providerOptions: { google: { imageConfig: { aspectRatio: "9:16" } } },
      abortSignal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    const image = response.files.find((f) => f.mediaType.startsWith("image/"));
    if (!image) throw new Error("the model returned no image");
    return { bytes: Buffer.from(image.uint8Array), mediaType: image.mediaType, model };
  } catch (error) {
    throw new ExternalServiceError(
      "gateway",
      "image_failed",
      `Image generation failed: ${error instanceof Error ? error.message : String(error)}`,
      true,
    );
  }
}
