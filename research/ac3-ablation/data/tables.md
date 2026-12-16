# AC3 ablation tables

head: 65ff1d6; generated: 2026-12-16T12:14:35.566Z
runtime: {"routerModel":"glm-5.3-flash","embedderModel":"gemini-embedding-001","deciderModel":"clef:27b","benchAdoption":"provisional","roleAssignment":"catalog defaults (model_role_assignments read as empty)","retrievalKnobs":{},"keyAlias":true}

## Arm means

| arm | questions | mean source-type recall | mean citation-address recall | paid micro-USD |
| --- | --------- | ----------------------- | ---------------------------- | -------------- |
| A   | 21        | 0.976                   | 0.905                        | 20250          |
| B   | 21        | 0.976                   | 0.952                        | 57441          |
| C   | 21        | 0.976                   | 0.952                        | 56878          |

## Means on meaningful subsets

| subset                       | n   | A source | A address | B source | B address | C source | C address |
| ---------------------------- | --- | -------- | --------- | -------- | --------- | -------- | --------- |
| all fixture rows             | 21  | 0.976    | 0.905     | 0.976    | 0.952     | 0.976    | 0.952     |
| answerable rows              | 19  | 0.974    | 0.895     | 0.974    | 0.947     | 0.974    | 0.947     |
| rows with required citations | 18  | 0.972    | 0.889     | 0.972    | 0.944     | 0.972    | 0.944     |

## Per-question results

| question  | A source | A address | B source | B address | C source | C address | Δ B−A source | Δ B−A address | B router sources            | B filters                                                                          |
| --------- | -------- | --------- | -------- | --------- | -------- | --------- | ------------ | ------------- | --------------------------- | ---------------------------------------------------------------------------------- |
| gs-v0-001 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","tafsir","hadith"] | {"sourceType":["quran","tafsir","hadith"]}                                         |
| gs-v0-002 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","tafsir","hadith"] | {"sourceType":["quran","tafsir","hadith"]}                                         |
| gs-v0-003 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"]}                                                          |
| gs-v0-004 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"]}                                                          |
| gs-v0-005 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","tafsir","hadith"] | {"sourceType":["quran","tafsir","hadith"]}                                         |
| gs-v0-006 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","hadith","kitab"]  | {"sourceType":["quran","hadith","kitab"]}                                          |
| gs-v0-008 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"]}                                                          |
| gs-v0-009 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","tafsir","hadith"] | {"sourceType":["quran","tafsir","hadith"]}                                         |
| gs-v0-010 | 0.5      | 0         | 0.5      | 0         | 0.5      | 0         | 0            | 0             | ["quran","hadith","kitab"]  | {"sourceType":["quran","hadith","kitab"]}                                          |
| gs-v0-011 | 1        | 0         | 1        | 1         | 1        | 1         | 0            | 1             | ["hadith"]                  | {"sourceType":["hadith"],"grade":["sahih"],"chainGrade":["sahih"]}                 |
| gs-v0-012 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | []                          | {}                                                                                 |
| gs-v0-013 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"]}                                                          |
| gs-v0-014 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","tafsir","hadith"] | {"sourceType":["quran","tafsir","hadith"]}                                         |
| gs-v0-015 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","tafsir","hadith"] | {"sourceType":["quran","tafsir","hadith"]}                                         |
| gs-v0-016 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"]}                                                          |
| gs-v0-017 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","hadith","kitab"]  | {"sourceType":["quran","hadith","kitab"]}                                          |
| gs-v0-018 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","hadith","kitab"]  | {"sourceType":["quran","hadith","kitab"],"grade":["sahih"],"chainGrade":["sahih"]} |
| gs-v0-019 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | []                          | {}                                                                                 |
| gs-v0-020 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"]}                                                          |
| gs-v0-021 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["hadith"]                  | {"sourceType":["hadith"],"grade":["sahih"],"chainGrade":["sahih"]}                 |
| gs-v0-022 | 1        | 1         | 1        | 1         | 1        | 1         | 0            | 0             | ["quran","hadith","kitab"]  | {"sourceType":["quran","hadith","kitab"]}                                          |

Questions where B < A: source-type 0, citation-address 0. Questions where B > A on address: 1.

## Required citations by arm

| question  | required              | A                              | B                              | C                              |
| --------- | --------------------- | ------------------------------ | ------------------------------ | ------------------------------ |
| gs-v0-001 | QS. 2:255             | QS. 2:255: present             | QS. 2:255: present             | QS. 2:255: present             |
| gs-v0-002 | QS. 2:43              | QS. 2:43: present              | QS. 2:43: present              | QS. 2:43: present              |
| gs-v0-003 | HR. Bukhari no. 191   | HR. Bukhari no. 191: present   | HR. Bukhari no. 191: present   | HR. Bukhari no. 191: present   |
| gs-v0-004 | HR. Tirmidhi no. 2646 | HR. Tirmidhi no. 2646: present | HR. Tirmidhi no. 2646: present | HR. Tirmidhi no. 2646: present |
| gs-v0-005 | QS. 112:1             | QS. 112:1: present             | QS. 112:1: present             | QS. 112:1: present             |
| gs-v0-006 | HR. Bukhari no. 1108  | HR. Bukhari no. 1108: present  | HR. Bukhari no. 1108: present  | HR. Bukhari no. 1108: present  |
| gs-v0-008 | HR. Bukhari no. 5026  | HR. Bukhari no. 5026: present  | HR. Bukhari no. 5026: present  | HR. Bukhari no. 5026: present  |
| gs-v0-009 | QS. 89:28             | QS. 89:28: present             | QS. 89:28: present             | QS. 89:28: present             |
| gs-v0-010 | QS. 2:275             | QS. 2:275: MISSING             | QS. 2:275: MISSING             | QS. 2:275: MISSING             |
| gs-v0-011 | HR. Muslim no. 534    | HR. Muslim no. 534: MISSING    | HR. Muslim no. 534: present    | HR. Muslim no. 534: present    |
| gs-v0-012 | QS. 1:1               | QS. 1:1: present               | QS. 1:1: present               | QS. 1:1: present               |
| gs-v0-013 | HR. Muslim no. 5265   | HR. Muslim no. 5265: present   | HR. Muslim no. 5265: present   | HR. Muslim no. 5265: present   |
| gs-v0-014 | QS. 98:5              | QS. 98:5: present              | QS. 98:5: present              | QS. 98:5: present              |
| gs-v0-015 | QS. 1:2               | QS. 1:2: present               | QS. 1:2: present               | QS. 1:2: present               |
| gs-v0-016 | HR. Bukhari no. 1395  | HR. Bukhari no. 1395: present  | HR. Bukhari no. 1395: present  | HR. Bukhari no. 1395: present  |
| gs-v0-017 | HR. Nasai no. 5144    | HR. Nasai no. 5144: present    | HR. Nasai no. 5144: present    | HR. Nasai no. 5144: present    |
| gs-v0-021 | HR. Bukhari no. 191   | HR. Bukhari no. 191: present   | HR. Bukhari no. 191: present   | HR. Bukhari no. 191: present   |
| gs-v0-022 | HR. Bukhari no. 5971  | HR. Bukhari no. 5971: present  | HR. Bukhari no. 5971: present  | HR. Bukhari no. 5971: present  |

## gs-v0-014 retrieval detail

question: Apa makna ikhlas berdasarkan QS. 98:5?
expectedSourceTypes: ["quran"]; requiredCitations: ["QS. 98:5"]

### arm A

metrics: source-type 1, address 1; required [{"label":"QS. 98:5","present":true}]
route: intent=baseline; sources=[]; filters={}
sub-queries: [{"text":"Apa makna ikhlas berdasarkan QS. 98:5?"}]
filter relaxations: []
retrieval: {"chunkCount":32,"originCounts":{"caller_priority":3,"fused":13,"scope_expansion":4,"verse_neighbours":12}}; rerank {"outcome":"applied","reason":null,"candidates":13}
QS. 98 / required chunks (4):

- QS. 98:5 · quran · origin=scope_expansion · required=["QS. 98:5"]
- QS. 98:6 · quran · origin=scope_expansion · required=[]
- QS. 98:7 · quran · origin=scope_expansion · required=[]
- QS. 98:8 · quran · origin=scope_expansion · required=[]

### arm B

metrics: source-type 1, address 1; required [{"label":"QS. 98:5","present":true}]
route: intent=factual; sources=["quran","tafsir","hadith"]; filters={"sourceType":["quran","tafsir","hadith"]}
sub-queries: [{"text":"Apa makna ikhlas berdasarkan QS. 98:5?","role":"factual","origin":"rule"},{"text":"tafsir QS Al-Bayyinah ayat 5 tentang mukhlisina lahud-din dan definisi ikhlas dalam beribadah","role":"factual","origin":"model"},{"text":"makna harfiyah kata ikhlas dan mukhlish dalam mufradat bahasa Arab versi Raghib al-Isfahani","role":"factual","origin":"model"},{"text":"hadits innamal a'malu bin-niyyat sebagai dalil penguat konsep ikhlas dalam ibadah","role":"dalil","origin":"model"}]
filter relaxations: []
retrieval: {"chunkCount":55,"originCounts":{"caller_priority":3,"fused":33,"scope_expansion":7,"verse_neighbours":12}}; rerank {"outcome":"applied","reason":null,"candidates":33}
QS. 98 / required chunks (8):

- QS. 98:5 · quran · origin=fused · required=["QS. 98:5"]
- QS. 98:6 · quran · origin=scope_expansion · required=[]
- QS. 98:7 · quran · origin=scope_expansion · required=[]
- QS. 98:8 · quran · origin=scope_expansion · required=[]
- QS. 98:1 · quran · origin=scope_expansion · required=[]
- QS. 98:2 · quran · origin=scope_expansion · required=[]
- QS. 98:3 · quran · origin=scope_expansion · required=[]
- QS. 98:4 · quran · origin=scope_expansion · required=[]

### arm C

metrics: source-type 1, address 1; required [{"label":"QS. 98:5","present":true}]
route: intent=router-subqueries-only; sources=[]; filters={}
sub-queries: [{"text":"Apa makna ikhlas berdasarkan QS. 98:5?","role":"factual","origin":"rule"},{"text":"tafsir QS Al-Bayyinah ayat 5 tentang mukhlisina lahud-din dan definisi ikhlas dalam beribadah","role":"factual","origin":"model"},{"text":"makna harfiyah kata ikhlas dan mukhlish dalam mufradat bahasa Arab versi Raghib al-Isfahani","role":"factual","origin":"model"},{"text":"hadits innamal a'malu bin-niyyat sebagai dalil penguat konsep ikhlas dalam ibadah","role":"dalil","origin":"model"}]
filter relaxations: []
retrieval: {"chunkCount":70,"originCounts":{"caller_priority":3,"fused":48,"scope_expansion":7,"verse_neighbours":12}}; rerank {"outcome":"applied","reason":null,"candidates":48}
QS. 98 / required chunks (8):

- QS. 98:5 · quran · origin=fused · required=["QS. 98:5"]
- QS. 98:6 · quran · origin=scope_expansion · required=[]
- QS. 98:7 · quran · origin=scope_expansion · required=[]
- QS. 98:8 · quran · origin=scope_expansion · required=[]
- QS. 98:1 · quran · origin=scope_expansion · required=[]
- QS. 98:2 · quran · origin=scope_expansion · required=[]
- QS. 98:3 · quran · origin=scope_expansion · required=[]
- QS. 98:4 · quran · origin=scope_expansion · required=[]

## Spend by purpose and model

| arm | experiment | purpose | model                | calls | tokens in | tokens out | cost micro-USD |
| --- | ---------- | ------- | -------------------- | ----- | --------- | ---------- | -------------- |
| A   | E0         | embed   | gemini-embedding-001 | 1     | 10        | 0          | 2              |
| A   | E0         | rerank  | clef:27b             | 1     | 9852      | 0          | 2365           |
| B   | E0         | embed   | gemini-embedding-001 | 1     | 65        | 0          | 10             |
| B   | E0         | intent  | glm-5.3-flash        | 1     | 325       | 913        | 506            |
| B   | E0         | rerank  | clef:27b             | 1     | 13100     | 0          | 3144           |
| A   | E1         | embed   | gemini-embedding-001 | 21    | 293       | 0          | 53             |
| A   | E1         | rerank  | clef:27b             | 21    | 84111     | 0          | 20197          |
| B   | E1         | embed   | gemini-embedding-001 | 21    | 1599      | 0          | 250            |
| B   | E1         | intent  | glm-5.3-flash        | 21    | 6859      | 17715      | 9896           |
| B   | E1         | rerank  | clef:27b             | 21    | 197024    | 0          | 47295          |
| C   | E2         | embed   | gemini-embedding-001 | 21    | 1599      | 0          | 250            |
| C   | E2         | rerank  | clef:27b             | 21    | 235909    | 0          | 56628          |
| A   | E3         | embed   | gemini-embedding-001 | 1     | 14        | 0          | 3              |
| A   | E3         | rerank  | clef:27b             | 1     | 2586      | 0          | 621            |
| B   | E3         | embed   | gemini-embedding-001 | 1     | 78        | 0          | 12             |
| B   | E3         | intent  | glm-5.3-flash        | 1     | 331       | 1165       | 633            |
| B   | E3         | rerank  | clef:27b             | 1     | 7993      | 0          | 1919           |

Ledger total: 143784 micro-USD across 157 paid calls.
