#!/usr/bin/env python3
"""Write the full HTML5 named character reference table (WHATWG list, as shipped
in Python's stdlib html.entities.html5) to data/html5-entities.json.

The research prototype uses this table to test whether a complete renderer
closes the entity-encoding bypass; it is data, not production code.
"""
import html.entities
import json
from pathlib import Path

out = Path(__file__).resolve().parent.parent / "data" / "html5-entities.json"
out.write_text(
    json.dumps(html.entities.html5, ensure_ascii=False, sort_keys=True, indent=0),
    encoding="utf-8",
)
print(f"wrote {out} ({len(html.entities.html5)} names)")
