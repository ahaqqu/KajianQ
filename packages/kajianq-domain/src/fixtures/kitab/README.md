# Kitab test fixtures — provenance

Two verbatim excerpts of one staged transcription, committed at a few kilobytes so
the parser and chunker are tested against the shape the corpus actually has. The
full transcription (10.4 MB) is **not** in the repo: raw corpus bytes belong in
R2 (ADR-0006), and no test may depend on a file that size.

| File                              | What it is                                                                                                                                                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `al-umm-opening.txt`              | Lines 1–109 of `0204Shafici.Umm.Shamela0001655-ara1`: the transcription header, the opening page milestone, the first kitab heading, two bab headings, a page break that falls mid-sentence, and the marker that closes that page |
| `al-umm-heading-continuation.txt` | Lines 48461–48476 of the same file: a heading the conversion wrapped across three lines, with the stray markup it left behind                                                                                                     |

Source: OpenITI RELEASE `0204Shafici.Umm.Shamela0001655-ara1`, a typed
transcription of Shamela book 1655 — **Al-Umm** by al-Shafiʿi (d. 204 H), Dār
al-Maʿrifa, Beirut, 1410 H / 1990 CE, 8 volumes. Rights: the work is public
domain; OpenITI and Shamela declare no licence for the transcription, which is
recorded as a flagged residual in `NOTICES/DATASETS.md` (ADR-0072).

The excerpts are reproduced verbatim — the parser's whole job is to read these
markers — and each test that needs a malformed variant derives it from these
bytes rather than from a hand-written imitation.
