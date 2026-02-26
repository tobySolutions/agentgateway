/**
 * Model pricing tables in dollars per million tokens.
 * Updated as of 2025 pricing.
 */

export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  // Anthropic Models
  "claude-sonnet-4-20250514": {
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  "claude-haiku-4-5-20251001": {
    inputPerMillion: 0.80,
    outputPerMillion: 4.0,
    cacheReadPerMillion: 0.08,
    cacheWritePerMillion: 1.0,
  },
  "claude-opus-4-20250514": {
    inputPerMillion: 15.0,
    outputPerMillion: 75.0,
    cacheReadPerMillion: 1.5,
    cacheWritePerMillion: 18.75,
  },
  "claude-3-5-sonnet-20241022": {
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cacheReadPerMillion: 0.3,
    cacheWritePerMillion: 3.75,
  },
  "claude-3-5-haiku-20241022": {
    inputPerMillion: 0.80,
    outputPerMillion: 4.0,
    cacheReadPerMillion: 0.08,
    cacheWritePerMillion: 1.0,
  },

  // OpenAI Models
  "gpt-4o": {
    inputPerMillion: 2.5,
    outputPerMillion: 10.0,
  },
  "gpt-4o-2024-11-20": {
    inputPerMillion: 2.5,
    outputPerMillion: 10.0,
  },
  "gpt-4o-mini": {
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
  },
  "gpt-4-turbo": {
    inputPerMillion: 10.0,
    outputPerMillion: 30.0,
  },
  "gpt-4": {
    inputPerMillion: 30.0,
    outputPerMillion: 60.0,
  },
  "gpt-3.5-turbo": {
    inputPerMillion: 0.5,
    outputPerMillion: 1.5,
  },
  "o1": {
    inputPerMillion: 15.0,
    outputPerMillion: 60.0,
  },
  "o1-mini": {
    inputPerMillion: 3.0,
    outputPerMillion: 12.0,
  },
  "o3-mini": {
    inputPerMillion: 1.1,
    outputPerMillion: 4.4,
  },
};

/**
 * Calculate the cost for a given number of tokens on a specific model.
 */
export function calculateCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens: number = 0,
  cacheWriteTokens: number = 0,
): number {
  const pricing = MODEL_PRICING[model];
  if (!pricing) {
    return 0;
  }

  let cost = 0;
  cost += (inputTokens / 1_000_000) * pricing.inputPerMillion;
  cost += (outputTokens / 1_000_000) * pricing.outputPerMillion;

  if (cacheReadTokens > 0 && pricing.cacheReadPerMillion) {
    cost += (cacheReadTokens / 1_000_000) * pricing.cacheReadPerMillion;
  }
  if (cacheWriteTokens > 0 && pricing.cacheWritePerMillion) {
    cost += (cacheWriteTokens / 1_000_000) * pricing.cacheWritePerMillion;
  }

  return cost;
}

/**
 * Get the pricing for a model. Returns null if the model is unknown.
 */
export function getModelPricing(model: string): ModelPricing | null {
  return MODEL_PRICING[model] ?? null;
}

/**
 * List all known model names.
 */
export function listKnownModels(): string[] {
  return Object.keys(MODEL_PRICING);
}

/**
 * Add or update pricing for a model at runtime.
 */
export function setModelPricing(model: string, pricing: ModelPricing): void {
  MODEL_PRICING[model] = pricing;
}
