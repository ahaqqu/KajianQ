import { describe, expect, it } from "vite-plus/test";
import { KitabParseError } from "./kitab-error";
import { parseKitabText } from "./kitab-parse";
import { KITAB_COVERAGE_FLOOR } from "./kitab-coverage";
import {
  KITAB_WORKS,
  getKitabWork,
  kitabVolumeCount,
  kitabVolumeVerified,
  statedVolumeCount,
  type KitabWorkId,
} from "./kitab-source";

/**
 * The registry and its header-confirms-the-edition gate, one case per title.
 *
 * The headers below are the transcriptions' own `#META#` values, copied
 * verbatim: a header built from the registry entry would confirm nothing. Each
 * case parses a tiny body carrying one page marker, so the gate and the
 * volume-set rule are exercised without the staged source files — no test may
 * depend on those.
 */

function header(meta: Record<string, string>): string {
  const lines = Object.entries(meta).map(([key, value]) => `#META# ${key}\t:: ${value}`);
  return `${lines.join("\n")}\n#META#Header#End#\n`;
}

const BODY = "### | كتاب الطهارة\n# نص\n# PageV01P001\n";

const HEADERS: Record<KitabWorkId, Record<string, string>> = {
  "al-umm": {
    "011.AuthorDIED": "204",
    "020.BookTITLE": "الأم",
    "022.BookVOLS": "8",
    "041.EdNUMBER": "بدون طبعة",
    "043.EdPUBLISHER": "دار المعرفة - بيروت",
    "045.EdYEAR": "1410هـ/1990م",
  },
  muwatta: {
    "011.AuthorDIED": "179",
    "020.BookTITLE": "موطأ الإمام مالك",
    "022.BookVOLS": "2",
    "043.EdPUBLISHER": "دار إحياء التراث العربي",
    "044.EdPLACE": "مصر",
    "045.EdYEAR": "-",
  },
  mudawwana: {
    "011.AuthorDIED": "179",
    "020.BookTITLE": "المدونة الكبرى",
    "022.BookVOLS": "16*6",
    "043.EdPUBLISHER": "دار صادر",
  },
  "musnad-ahmad": {
    "011.AuthorDIED": "241",
    "020.BookTITLE": "مسند الإمام أحمد بن حنبل",
    "022.BookVOLS": "6",
    "043.EdPUBLISHER": "مؤسسة قرطبة",
    "044.EdPLACE": "مصر",
    "045.EdYEAR": "NODATA",
  },
  darimi: {
    "011.AuthorDIED": "255",
    "020.BookTITLE": "سنن الدارمي",
    "022.BookVOLS": "2",
    "041.EdNUMBER": "الأولى",
    "043.EdPUBLISHER": "دار الكتاب العربي",
    "045.EdYEAR": "1407",
  },
  "tahdhib-akhlaq": {
    "011.AuthorDIED": "421",
    "020.BookTITLE": "تهذيب الأخلاق وتطهير الأعراق",
    "022.BookVOLS": "1",
    "041.EdNUMBER": "الأولى",
    "043.EdPUBLISHER": "مكتبة الثقافة الدينية",
  },
  ihya: {
    "011.AuthorDIED": "505",
    "020.BookTITLE": "إحياء علوم الدين",
    "022.BookVOLS": "4",
    "043.EdPUBLISHER": "دار االمعرفة",
  },
};

/** The six titles this batch ingests; al-umm is the tracer already in the corpus. */
const BATCH: readonly KitabWorkId[] = [
  "muwatta",
  "mudawwana",
  "musnad-ahmad",
  "darimi",
  "tahdhib-akhlaq",
  "ihya",
];

function failure(source: string, workId: KitabWorkId, options = {}): KitabParseError {
  try {
    parseKitabText(source, workId, options);
  } catch (error) {
    if (error instanceof KitabParseError) return error;
    throw error;
  }
  throw new Error(`expected ${workId} to refuse this transcription`);
}

function withMeta(workId: KitabWorkId, changes: Record<string, string>): string {
  return header({ ...HEADERS[workId], ...changes }) + BODY;
}

describe("kitab registry", () => {
  it("carries one consistent entry per work, each stating its edition and volume set", () => {
    for (const [key, work] of Object.entries(KITAB_WORKS)) {
      expect(work.id, key).toBe(key);
      expect(work.title.length, key).toBeGreaterThan(0);
      expect(work.titleAr.length, key).toBeGreaterThan(0);
      expect(work.author.length, key).toBeGreaterThan(0);
      expect(work.rights.workPublicDomain, key).toBe(true);
      expect(work.rights.transcriptionLicence, key).toBe("none-declared");
      expect(work.coverage, key).toBe(KITAB_COVERAGE_FLOOR);
      expect(work.textLayers, key).toContain("matn");
      expect(work.edition.marker.title.length, key).toBeGreaterThan(0);
      expect(work.edition.marker.publisher.length, key).toBeGreaterThan(0);
      if (work.volumes.kind === "numbered") {
        expect(work.volumes.count, key).toBeGreaterThan(0);
        // A header-established count states no separate statement; a count the
        // page markers established says why the header's text was not used.
        if (work.volumes.provenance === "header") {
          expect(work.volumes.headerStatement, key).toBeNull();
        } else {
          expect(work.volumes.note, key).not.toBeNull();
        }
      } else {
        expect(work.volumes.evidence.length, key).toBeGreaterThan(0);
        expect(work.volumes.reason.length, key).toBeGreaterThan(0);
      }
    }
  });

  it("declares the same citable-share floor on every title", () => {
    for (const [key, work] of Object.entries(KITAB_WORKS)) {
      expect(work.coverage, key).toBe(KITAB_COVERAGE_FLOOR);
      expect(work.coverage.minimumCitableShare, key).toBe(0.5);
    }
  });

  it("records the transcription's own author line when it differs from the authored work", () => {
    // Al-Mudawwana transmits Malik's fiqh; the authored work is Sahnun's, and the
    // difference is declared on the entry instead of resolved by rewriting either.
    const mudawwana = getKitabWork("mudawwana");
    expect(mudawwana.authorDiedHijri).toBe(240);
    expect(mudawwana.headerAuthorDiedHijri).toBe(179);
    expect(mudawwana.attributionNote).toContain("Malik");
    for (const work of Object.values(KITAB_WORKS)) {
      if (work.id === "mudawwana") continue;
      expect(work.headerAuthorDiedHijri, work.id).toBe(work.authorDiedHijri);
      expect(work.attributionNote, work.id).toBeNull();
    }
  });

  it("confirms the edition from each batch title's own header", () => {
    for (const workId of BATCH) {
      const parsed = parseKitabText(header(HEADERS[workId]) + BODY, workId, {
        requireEdition: true,
      });
      expect(parsed.editionConfirmed, workId).toBe(true);
      const work = getKitabWork(workId);
      expect(parsed.stats.volumeSet.count, workId).toBe(kitabVolumeCount(work));
    }
  });

  it("refuses a header whose title, publisher or year names another edition", () => {
    for (const workId of BATCH) {
      expect(
        failure(withMeta(workId, { "020.BookTITLE": "كتاب آخر" }), workId).reason,
        workId,
      ).toBe("edition-mismatch");
      expect(
        failure(withMeta(workId, { "043.EdPUBLISHER": "دار مجهولة" }), workId).reason,
        workId,
      ).toBe("edition-mismatch");
    }
    // A title that declares print years refuses a header stating different ones.
    const wrongYear = failure(withMeta("darimi", { "045.EdYEAR": "1408" }), "darimi");
    expect(wrongYear.reason).toBe("edition-mismatch");
    expect(wrongYear.message).toContain("1407");
  });

  it("does not skip the edition gate for a title whose volume set came from page markers", () => {
    expect(
      failure(withMeta("mudawwana", { "043.EdPUBLISHER": "دار مجهولة" }), "mudawwana").reason,
    ).toBe("edition-mismatch");
  });
});

describe("kitab volume set declarations", () => {
  it("confirms Al-Muwatta's two-volume set from its header", () => {
    const work = getKitabWork("muwatta");
    expect(work.volumes).toMatchObject({
      kind: "numbered",
      count: 2,
      provenance: "header",
    });
    const parsed = parseKitabText(header(HEADERS.muwatta) + BODY, "muwatta", {
      requireEdition: true,
    });
    expect(parsed.editionConfirmed).toBe(true);
    expect(parsed.stats.volumeVerified).toBe(true);
  });

  it("never reads prose or an expression as a count", () => {
    // 16*6 is not a number; the count is the one the page markers name, and the
    // header's own text travels verbatim beside its provenance.
    expect(statedVolumeCount("8 (منهم مجلد للمقدمة، و 3 للفهارس)")).toBeNull();
    expect(statedVolumeCount(null)).toBeNull();
    expect(Number("16*6")).toBeNaN();
    const mudawwana = parseKitabText(header(HEADERS.mudawwana) + BODY, "mudawwana");
    expect(mudawwana.stats.volumeSet).toEqual({
      kind: "numbered",
      count: 16,
      provenance: "page-markers",
      headerStatement: "16*6",
    });
    expect(Number(mudawwana.meta.volumeStatement)).toBeNaN();
    expect(mudawwana.meta.volumeStatement).toBe("16*6");
    // The leading number is a cross-check of the pinned count, not the count.
    expect(statedVolumeCount(mudawwana.meta.volumeStatement)).toBe(16);
    expect(mudawwana.stats.volumeVerified).toBe(true);

    const musnad = parseKitabText(header(HEADERS["musnad-ahmad"]) + BODY, "musnad-ahmad");
    expect(musnad.stats.volumeSet.count).toBe(6);
    expect(musnad.stats.volumeSet.provenance).toBe("header");
    expect(musnad.meta.volumeStatement).toBe("6");
    expect(musnad.stats.volumeVerified).toBe(true);
    expect(getKitabWork("musnad-ahmad").volumes.headerStatement).toBeNull();
  });

  it("reports a set as unverified when the header states no count", () => {
    const mudawwana = getKitabWork("mudawwana");
    expect(kitabVolumeVerified(mudawwana, null)).toBe(false);
    expect(kitabVolumeVerified(mudawwana, "16*6")).toBe(true);
    expect(kitabVolumeVerified(getKitabWork("al-umm"), null)).toBe(false);
    expect(kitabVolumeVerified(getKitabWork("al-umm"), "8")).toBe(true);
  });

  it("requires the header to state the count the registry took from the header", () => {
    const withoutVolumes = { ...HEADERS.darimi };
    delete withoutVolumes["022.BookVOLS"];
    const refused = failure(header(withoutVolumes) + BODY, "darimi");
    expect(refused.reason).toBe("edition-mismatch");
    expect(refused.message).toContain("022.BookVOLS");
  });

  it("refuses a marker-derived title whose header drops the statement it records", () => {
    const withoutStatement = { ...HEADERS.mudawwana };
    delete withoutStatement["022.BookVOLS"];
    const refused = failure(header(withoutStatement) + BODY, "mudawwana");
    expect(refused.reason).toBe("edition-mismatch");
    expect(refused.message).toContain("16*6");
  });

  it("refuses a transcription whose page markers cover only a small share of its text", () => {
    const body = [
      "# PageV01P001",
      "### | [الموطأ]",
      `# ${"كلمة ".repeat(60)}`,
      "# PageV00P000",
      "# نص",
      "# PageV01P002",
    ].join("\n");
    const refused = failure(header(HEADERS.muwatta) + body, "muwatta");
    expect(refused.reason).toBe("coverage-insufficient");
    expect(refused.message).toContain("% of the transcription's text");
    expect(refused.message).toContain("What would unblock it");
  });

  it("refuses a header whose volume statement differs from the one the title records", () => {
    const changed = failure(withMeta("mudawwana", { "022.BookVOLS": "8*6" }), "mudawwana");
    expect(changed.reason).toBe("edition-mismatch");
    expect(changed.message).toContain("8*6");
  });

  it("keeps the completeness check on a title whose count the page markers established", () => {
    // A body carrying one volume cannot pass as the whole 16-volume work, so a
    // skipped header never turns the check off.
    const skipped = failure(header(HEADERS.mudawwana) + BODY, "mudawwana", {
      requireVolumes: true,
    });
    expect(skipped.reason).toBe("volume-coverage");
    expect(skipped.message).toContain("2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16");
  });

  it("refuses a marker outside a volume set the page markers established", () => {
    const outside = failure(
      header(HEADERS.mudawwana) + "### | كتاب\n# نص\n# PageV17P001\n",
      "mudawwana",
    );
    expect(outside.reason).toBe("volume-coverage");
    expect(outside.message).toContain("volume 17");
  });

  it("reports a declared volume no marker reaches, and refuses it when the whole work is required", () => {
    const parsed = parseKitabText(header(HEADERS.darimi) + BODY, "darimi");
    expect(parsed.stats.missingVolumes).toEqual([2]);
    const refused = failure(header(HEADERS.darimi) + BODY, "darimi", { requireVolumes: true });
    expect(refused.reason).toBe("volume-coverage");
    expect(refused.message).toContain("volume 2 of 2");
  });
});
