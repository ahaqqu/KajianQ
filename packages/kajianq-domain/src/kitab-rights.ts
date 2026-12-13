import type { KitabRights } from "./kitab-source";

/**
 * The rights residual an OpenITI-family provider leaves.
 *
 * The transcription is public domain because the work is, but the provider
 * states no terms for the file itself. That silence is recorded as a flagged
 * residual in `NOTICES/DATASETS.md` (ADR-0072) — never as a grant.
 */
export function noLicence(provider: string, authorDiedHijri: number): KitabRights {
  return {
    workPublicDomain: true,
    transcriptionLicence: "none-declared",
    note: `${provider} declares no licence for the transcription; the underlying work is public domain (author d. ${authorDiedHijri} H). Recorded as a flagged residual in NOTICES/DATASETS.md — not a grant.`,
  };
}
