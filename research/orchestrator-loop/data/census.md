# E1 census — kitab citations in the 16 answered stage-0 questions

Answered questions: 16
Kitab citations: 82
With work text immediately before the address: 80; no immediate work text: 2
By form: {"work-only":1,"full-label":71,"short-title-work":5,"no-immediate-work":2,"author-only":3}
Page ranges: 1; bab written: 47; same-address collisions: 0

| question              | kitab | forms                                                        |
| --------------------- | ----: | ------------------------------------------------------------ |
| zakat fitrah          |     1 | {"work-only":1}                                              |
| salam                 |     0 | {}                                                           |
| wudu batal            |     7 | {"full-label":7}                                             |
| nisab emas            |     4 | {"full-label":4}                                             |
| jama shalat           |     2 | {"full-label":2}                                             |
| adab murid            |     7 | {"full-label":7}                                             |
| sabar                 |     3 | {"full-label":3}                                             |
| barang belum dimiliki |     1 | {"full-label":1}                                             |
| syarat shalat         |     4 | {"full-label":4}                                             |
| taubat                |    19 | {"full-label":13,"short-title-work":5,"no-immediate-work":1} |
| syubhat               |     4 | {"author-only":1,"no-immediate-work":1,"full-label":2}       |
| hasad                 |     6 | {"full-label":6}                                             |
| puasa musafir         |     7 | {"full-label":5,"author-only":2}                             |
| zakat mal             |     9 | {"full-label":9}                                             |
| keutamaan ilmu        |     0 | {}                                                           |
| menyentuh kulit       |     8 | {"full-label":8}                                             |

## Known-case battery (real gate)

| case                                  | expected   | outcome    | pass |
| ------------------------------------- | ---------- | ---------- | ---- |
| fabricated kitab address              | ungrounded | ungrounded | yes  |
| fabricated hadith                     | ungrounded | ungrounded | yes  |
| real full label                       | grounded   | grounded   | yes  |
| ambiguous address, correct full label | ungrounded | ungrounded | yes  |
| wrong work name, retrieved address    | grounded   | grounded   | yes  |
| author-swapped                        | grounded   | grounded   | yes  |
| bare address                          | grounded   | grounded   | yes  |
| label minus bab                       | grounded   | grounded   | yes  |
| arabic-script work name               | grounded   | grounded   | yes  |
| real hadith                           | grounded   | grounded   | yes  |
| page range, head retrieved            | grounded   | grounded   | yes  |
| page range, tail retrieved            | ungrounded | ungrounded | yes  |
