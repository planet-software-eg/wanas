import OpenAI from 'openai';
import { IMAGE_GEN_TIMEOUT_MS, aiApiKey, aiBaseUrl, imageModel } from './config.js';

/**
 * The model provider. Every call goes through one OpenAI-compatible client, so the same code
 * talks to Groq, OpenAI, OpenRouter, Together, a self-hosted vLLM or anything else that speaks
 * `/chat/completions`. The endpoint, the key and the two model names all come from the
 * environment; nothing here is tied to a hosting platform.
 */

let chat: OpenAI | null = null;
let image: OpenAI | null = null;

/** Chat is available as soon as a key is set; the model name is the provider's default below. */
export const chatConfigured = (): boolean => Boolean(aiApiKey);

/**
 * Pictures are a separate capability: a provider with no image model simply cannot draw. The
 * routes answer that with an Arabic message instead of calling an endpoint that does not exist.
 */
export const imagesConfigured = (): boolean => Boolean(aiApiKey && imageModel);

export function chatClient(): OpenAI | null {
  if (!aiApiKey) return null;
  chat ??= new OpenAI({ apiKey: aiApiKey, baseURL: aiBaseUrl, timeout: 90_000, maxRetries: 1 });
  return chat;
}

export function imageClient(): OpenAI | null {
  if (!aiApiKey || !imageModel) return null;
  // No retries: one retried image request would be billed twice for a single picture.
  image ??= new OpenAI({ apiKey: aiApiKey, baseURL: aiBaseUrl, timeout: IMAGE_GEN_TIMEOUT_MS, maxRetries: 0 });
  return image;
}
