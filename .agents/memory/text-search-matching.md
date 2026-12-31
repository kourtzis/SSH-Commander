---
name: Text search matching
description: Letter-case traps when matching names and titles, especially Greek
---
Treat both lowercase forms of the Greek sigma as one letter when matching text without regard to case.

**Why:** JavaScript lowers a capital sigma to a different letter at the end of a word. A half-typed capitalised word then fails to match the full name, although plain Latin tests pass. Database lowercasing has its own trap: under some locales it leaves non-Latin letters alone.

**How to apply:** Compare in application code and fold the final sigma on both sides. Test with part of a capitalised Greek word, not only the whole word.
