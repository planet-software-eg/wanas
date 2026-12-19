import type OpenAI from 'openai';
import { IMAGE_GEN_STEPS, MAX_GENERATED_IMAGE_BYTES, MAX_IMAGE_PROMPT_CHARS, imageModel } from './config.js';
import { readImage, type StoredImage } from './images.js';

/**
 * Generated pictures. The chat model cannot draw, so the composer has an explicit button that
 * sends one message to the AI Gateway's image endpoint instead of the chat endpoint. Everything
 * here is deliberately narrow: one prompt, one small picture, one billed call, and a bounded
 * amount of picture data on the way back into the same `image_mime` / `image_data` columns.
 */

/** Why a prompt was refused. `long` is a cost guard, not a taste judgement. */
export type PromptProblem = 'empty' | 'long';

/** Why a generation did not produce a usable picture. */
export type GenerationProblem = 'refused' | 'failed' | 'large';

/** Which rung of the size/quality ladder produced the picture. */
export type GenerationTier = (typeof IMAGE_GEN_STEPS)[number]['label'];

export type GeneratedPicture = { image: StoredImage; tier: GenerationTier; reduced: boolean };

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/**
 * Reads the prompt for one picture. The cap keeps a caller from sending a novel to a model that
 * bills per token, and an empty prompt never reaches the gateway at all.
 */
export function readImagePrompt(value: unknown): { prompt: string } | { problem: PromptProblem } {
  if (typeof value !== 'string') return { problem: 'empty' };
  const prompt = value.replace(CONTROL, '').trim();
  if (!prompt) return { problem: 'empty' };
  if (prompt.length > MAX_IMAGE_PROMPT_CHARS) return { problem: 'long' };
  return { prompt };
}

/**
 * A refusal is the provider declining on policy grounds, which is the one failure the person can
 * fix by rewording. Everything else is a gateway or transport failure and reads the same to them.
 */
export function isRefusal(error: unknown): boolean {
  const value = error as { status?: unknown; code?: unknown; type?: unknown; message?: unknown } | null;
  if (!value || typeof value !== 'object') return false;
  const code = typeof value.code === 'string' ? value.code : '';
  const type = typeof value.type === 'string' ? value.type : '';
  const message = typeof value.message === 'string' ? value.message : '';
  if (code === 'moderation_blocked' || code === 'content_policy_violation') return true;
  if (/moderation|content_policy|safety_violation/i.test(type)) return true;
  if (value.status === 400 && /moderation|content policy|safety system/i.test(message)) return true;
  return false;
}

/**
 * A 400 that is not a policy refusal means the provider would not take these parameters at all,
 * and nothing was drawn, so the next rung of the ladder costs nothing to try.
 */
function isRejectedSettings(error: unknown): boolean {
  const value = error as { status?: unknown } | null;
  return value?.status === 400 && !isRefusal(error);
}

/**
 * Generates one picture and returns it in the same shape a stored message picture takes.
 *
 * The settings are a ladder: the largest, sharpest rung the provider accepts wins, and a rung it
 * refuses is skipped. `maxRetries` is the caller's job: a retried *generation* is billed twice, so
 * the client that is passed in must not retry, and a transport failure ends the attempt instead
 * of walking the ladder. The result goes through the same sniffer as an upload, with its own
 * (larger) byte cap, so nothing oversized or mistyped reaches the database or the browser.
 */
export async function generatePicture(
  client: OpenAI,
  prompt: string,
  signal: AbortSignal,
): Promise<GeneratedPicture | { problem: GenerationProblem }> {
  let last: GenerationProblem = 'failed';
  for (const step of IMAGE_GEN_STEPS) {
    let b64 = '';
    try {
      const response = await client.images.generate({
        model: imageModel,
        prompt,
        n: 1,
        size: step.size,
        quality: step.quality,
        output_format: 'jpeg',
        output_compression: step.compression,
      }, { signal });
      const first = response?.data?.[0];
      b64 = typeof first?.b64_json === 'string' ? first.b64_json : '';
    } catch (error) {
      if (isRefusal(error)) return { problem: 'refused' };
      // A refused set of parameters moves on; anything else (auth, transport, timeout) ends it.
      if (isRejectedSettings(error)) { last = 'failed'; continue; }
      return { problem: 'failed' };
    }
    if (!b64) return { problem: 'failed' };
    // No declared type: the bytes are sniffed, exactly as for an upload, so a provider that
    // answers with PNG instead of the JPEG we asked for still produces a correct row.
    const read = readImage({ data: b64 }, MAX_GENERATED_IMAGE_BYTES);
    if ('problem' in read) {
      if (read.problem === 'large') { last = 'large'; continue; }
      return { problem: 'failed' };
    }
    return { image: read.image, tier: step.label, reduced: step.label !== IMAGE_GEN_STEPS[0].label };
  }
  return { problem: last };
}
