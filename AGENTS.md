# goodStat Project Instructions

Always follow the locked **goodStat UI rules** in [`docs/ui-rules.md`](./docs/ui-rules.md) when building or modifying any screen, sheet, or component.

## Quick Reference (Locked UI Rules — Dec 26, 2026)

- **Improvements, not a redesign:** Keep the logo, `#E63D3A` red / `#131313` black / `#F2F2F2` & `#DAD9D4` off-white palette, light & dark themes, rounded cards, pill buttons, bottom sheets, floating black nav bar with red active pill and `+` button, score circles, court logging view, player/share cards, achievement tiers, ranks, and podium.
- **One hero per screen:** Largest element sits in the first view.
- **Five type styles only** (`.type-hero`, `.type-title`, `.type-section`, `.type-body`, `.type-meta` in `src/index.css`):
  - Hero: `48–64px / 900`
  - Title: `24px / 800` (one per screen)
  - Section: `17px / 800`
  - Body: `15px / 400`
  - Meta: `13px / 600`
- **Four button levels:** Primary (solid red pill, max 1 per screen/sheet), Strong (solid black / inverse in dark), Secondary (outline, max 2 visible), Quiet (text link). Touch targets `>= 44×44px`. Small white text on red uses `#C62A27`.
- **Filters & cards:** Selected filter chips use a light red tint (`.chip-filter-active`); unselected stay grey. Three card weights: hero (`.card-hero`), standard (`.card`), divider-only list row (`.list-row`). Spacing: 8px inside groups, 16px between cards, 24px between sections.
- **Progressive disclosure:** Show 3–5 items then "View all", hide empty/all-zero blocks, one filter row + `Filters` button, never hide Undo / live score / logging buttons behind a second tap, one pop-up at a time (combine multi-unlocks into one summary), show live-alerts opt-in once after the user first follows something.
- **Bottom nav clearance:** Every scrolling page must preserve at least `112px` of bottom padding (`.page-scroll-pad`) so the floating navigation bar never covers bottom actions (e.g. Save profile).

See [`docs/ui-rules.md`](./docs/ui-rules.md) for the full screen-by-screen checklist.
