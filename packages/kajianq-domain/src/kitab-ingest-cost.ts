/**
 * What the paid halves of a kitab ingest cost, stated as arithmetic over
 * measured corpus shape and the prices the model config carries.
 *
 * The estimate exists so the owner can decide a spent pass before it is spent:
 * it takes no vendor name and no model id — prices arrive as numbers the
 * composition root resolves from `models.json` — and it returns every
 * intermediate count, so a reader can redo the multiplication.
 *
 * **One paid track is priced.** Every chunk is embedded on the Arabic track
 * alone; there is no translation step to price, because a stored translation
 * exists only where a human made one (ADR-0073) and no kitab title here ships
 * one. Parent summaries are the optional second line, because the ingest
 * pipeline makes one call per parent when a summarizer is wired.
 */

/** Everything the arithmetic needs, every value explicit so nothing is hidden in a constant. */
export type KitabPaidRunInput = {
  /** Characters of citable Arabic that will be embedded (quarantined spans excluded). */
  citableChars: number;
  /** Parent documents the run will summarize; 0 when the summarizer is not wired. */
  parents: number;
  /** Arabic characters per token, as the tokenizer budget assumes. */
  charsPerToken: number;
  /** Characters of summary one parent's call returns. */
  summaryCharsPerParent: number;
  /** Average characters of a parent's children, the summary call's input. */
  charsPerParent: number;
  /** Prices in micro-USD per million tokens, as `models.json` states them. */
  prices: { embedIn: number; summaryIn: number; summaryOut: number };
};

export type KitabPaidRunEstimate = {
  embedInputTokens: number;
  summaryInputTokens: number;
  summaryOutputTokens: number;
  embeddingMicroUsd: number;
  summarizerMicroUsd: number;
  totalMicroUsd: number;
  totalUsd: number;
};

/** Tokens for a run of characters, rounded up: a partial token is still billed. */
function tokens(chars: number, charsPerToken: number): number {
  if (chars <= 0) return 0;
  if (!(charsPerToken > 0)) throw new RangeError("kitab cost: charsPerToken must be positive");
  return Math.ceil(chars / charsPerToken);
}

/** Micro-USD for a token count at a micro-USD-per-MTok price. */
function microUsd(tokenCount: number, pricePerMTok: number): number {
  if (pricePerMTok < 0) throw new RangeError("kitab cost: a price cannot be negative");
  return Math.round((tokenCount / 1_000_000) * pricePerMTok);
}

/** Price one paid kitab pass: embedding the Arabic track, and the optional summaries. */
export function estimateKitabPaidRun(input: KitabPaidRunInput): KitabPaidRunEstimate {
  const embedInputTokens = tokens(input.citableChars, input.charsPerToken);
  const summaryInputTokens = input.parents * tokens(input.charsPerParent, input.charsPerToken);
  const summaryOutputTokens =
    input.parents * tokens(input.summaryCharsPerParent, input.charsPerToken);

  const embeddingMicroUsd = microUsd(embedInputTokens, input.prices.embedIn);
  const summarizerMicroUsd =
    microUsd(summaryInputTokens, input.prices.summaryIn) +
    microUsd(summaryOutputTokens, input.prices.summaryOut);
  const totalMicroUsd = embeddingMicroUsd + summarizerMicroUsd;

  return {
    embedInputTokens,
    summaryInputTokens,
    summaryOutputTokens,
    embeddingMicroUsd,
    summarizerMicroUsd,
    totalMicroUsd,
    totalUsd: totalMicroUsd / 1_000_000,
  };
}
