# Markdown editing checklist

1. Check repository style, Markdown lint configuration, the nearest instructions
   and the owning template. Preserve file encoding, frontmatter keys, managed
   markers, task IDs and intentional hard breaks.
2. Keep heading levels consecutive, lists separated from paragraphs, table
   pipes escaped and code fences paired. Use a language identifier for code.
   Preserve existing anchors or update all inbound links when headings change.
3. Resolve relative links from the owning file. Check case, fragments, example
   commands and flags. Compare claims to code and tests. Keep release history
   and recorded evidence intact.
4. Verify generated Markdown with the same checks as hand-authored files.
   Inspect rendered tables, nested lists and fenced examples. Use repository
   lint, link and example checks when available, then run `git diff --check`.
5. Record what was actually checked. Never invent tool output or include
   credentials, personal paths or unredacted logs in examples.
