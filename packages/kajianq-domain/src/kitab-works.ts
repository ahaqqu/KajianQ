import type { KitabWork, KitabWorkId } from "./kitab-source";
import { IHYA, DARIMI, MUDAWWANA, MUWATTA, MUSNAD_AHMAD } from "./kitab-works-jk";
import { AL_UMM, TAHDHIB_AKHLAQ } from "./kitab-works-shamela";

/**
 * The batch the corpus carries: one entry per staged transcription, split by the
 * library each file came from because that is where its header's shape comes
 * from. Nothing here is inferred from a title page the file does not carry:
 * every entry records the edition and the volume statement its own header
 * states.
 */
export const KITAB_WORKS: Readonly<Record<KitabWorkId, KitabWork>> = {
  "al-umm": AL_UMM,
  muwatta: MUWATTA,
  mudawwana: MUDAWWANA,
  "musnad-ahmad": MUSNAD_AHMAD,
  darimi: DARIMI,
  "tahdhib-akhlaq": TAHDHIB_AKHLAQ,
  ihya: IHYA,
};
