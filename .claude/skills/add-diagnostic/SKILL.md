---
name: add-diagnostic
description: Use when adding or changing a compiler, scanner or editor diagnostic (an AMK#### or SST#### code) — which prefix it takes, where its message and English go, how its span is made, and which harness pins it.
---

# Adding a diagnostic

Read `.claude/rules/compiler.md` (Diagnostics) and `.claude/rules/i18n.md` first; they load when you
open the compiler or the message catalogs anyway.

1. **Pick the prefix by whose finding it is**, not by which file raises it.
   - `AMK####`: a condition AddmusicK itself reports. Port it from `AddmusicKsrc/` and cite the
     `Music.cpp` line in a comment at the call site.
   - `SST####`: a finding AddmusicK does not produce at all. Pick its band and decade from the
     table in `.claude/rules/compiler.md` (Diagnostics) — the song as a whole, a command the driver
     plays wrong, AddmusicK writing other bytes than the MML says, a note that does not sound — and
     take the next free code in that decade of `packages/core/src/messages/sst.ts`.
   - If AddmusicK accepts what you would flag, the finding is a warning or `severe`, never an error:
     the compiler is not permissive in either direction (root `CLAUDE.md`).
2. **Add the entry** to `packages/core/src/messages/amk.ts` or `sst.ts`, keyed by code, then by
   variant where one code says several things (`"0509.zero"`). Each entry is a function returning a
   `$localize` whose ID is `amk.NNNN[.variant]` / `sst.NNNN[.variant]` and whose source text is the ID
   and its placeholders, named: `` (label: number) => $localize`:@@sst.0712:sst.0712 ${label}:label:` ``.
   A text that varies by form (`a dot` / `N dots`) is one entry per form.
3. **Write the English** under the same ID in `web/src/locale/messages.en.json`, placeholders as
   `{$label}`. `npm run i18n` adds a stub for a new ID if you would rather fill one in.
4. **Raise it** with the entry, not a string. In `parser.ts`:
   `this.warn(start, end, "SST0712", SST["0712"](label))` and `this.info(...)` take a span;
   `this.error(code, message)` reports at the current position; `this.report(severity, start, end,
code, message)` covers `severe`. A span must map back to the text the author wrote — go through
   `spanAt`, never compute offsets into preprocessed text yourself. Raise it on failure paths too,
   so partial UI stays populated.
5. **Pin it** in the `scripts/selftest/` section that owns the construct for compiler diagnostics
   (the `[source, code, description]` tables; `.claude/rules/harnesses/selftest.md` lists the
   sections), or the harness that owns the module that raises it. Assert the span lands on the
   offending character, not only that the code appears.
6. **Suppression**: a code that is never an error gets an entry in `SUPPRESSIBLE`
   (`web/src/app/state/suppressible.ts`), described by its own catalog entry with `GAP` for the
   values, so the top bar's picker can offer it. An error never gets one.
7. **A fix**, where the finding has one mechanical answer that neither widens what AddmusicK accepts
   nor changes the music it was not asked to: a family in
   `web/src/app/output/diagnostics-list/fixes/`, with a `fixtest` case for the fix and one for each
   song it must not be offered on (`.claude/rules/problems.md`).
8. **Verify**: `npm run selftest`, then `npm run i18n:check`, then the
   `verify-change` skill for the rest.

If the new code starts a decade, or does not fit what its band's row in `.claude/rules/compiler.md`
says, change the row.
