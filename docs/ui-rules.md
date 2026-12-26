# goodStat UI rules
Dec 26, 2026 · @Geosan

## What stays
These are improvements to goodStat, not a redesign. Developers keep all of the following:
- Logo, red (`#E63D3A`), black (`#131313`) and off-white (`#F2F2F2` / `#DAD9D4`) palette, light and dark themes
- Rounded cards, pill buttons and bottom sheets
- Floating black navigation bar with the red active pill and the `+` button
- Score circles at the top of Feed and Games
- Court view for logging, player cards and share cards
- Badges, achievement tiers (Legend, Gold, Silver, Bronze), ranks and podium

## Hierarchy rules
Every screen has **one hero**, the thing the user came for. It is the largest element and sits in the first view.

Use **five type styles only**. Sizes assume a 390 px wide screen.

| Style | Size / weight | Use for |
| --- | --- | --- |
| Hero | 48–64 px / 900 | Live score, main stat |
| Title | 24 px / 800 | Screen name, one per screen |
| Section | 17 px / 800 | Card headings, names |
| Body | 15 px / 400 | Posts, descriptions |
| Meta | 13 px / 600 | Time, place, labels |

Buttons have four levels:

| Level | Look | Limit | Example |
| --- | --- | --- | --- |
| Primary | Solid red pill | One per screen or sheet | Share Card, + Sell |
| Strong | Solid black | Repeated core actions | +2, +3, Create game |
| Secondary | Outline | Two visible at most | Edit Profile, Follow |
| Quiet | Text link | As needed | View all, Skip |

- Red means primary action, live, selected or “you”. Filters that are not selected stay grey.
- Selected filter chips use a light red tint, so solid red stays for the primary action.
- Cards have three weights: hero (shadow), standard (border), list row (divider only). Don’t box every row.
- Space 8 px inside a group, 16 px between cards, 24 px between sections.
- Touch targets are at least 44 × 44 px.
- Small white text on red needs a darker red (about `#C62A27`) to stay readable.
- Keep `.overline { text-decoration: none; }` intact.

## Progressive disclosure rules
Show what the user needs now; keep the rest one tap away.

| Layer | What goes there | Pattern |
| --- | --- | --- |
| 1. On screen | Hero, primary action, up to 3 key facts | Card |
| 2. One tap | Details, filters, secondary actions | Bottom sheet, expand row, tab |
| 3. Its own page | Full history, all stats, settings | “View all →” |

- A list shows 3–5 items, then “View all”.
- Hide anything empty or all zeros.
- Show one filter row. Put other filters behind a Filters button, as Market already does.
- Never hide Undo, the live score or the logging buttons behind a second tap.
- Show one pop-up at a time. Combine several unlocks into one summary.
- Show a setting prompt such as live alerts once, after the user first follows something.

## Screen by screen
**Fix first:** the navigation bar covers content, including Save profile. Add at least `112 px` of bottom padding to every scrolling page.

| Screen | Hero | Change |
| --- | --- | --- |
| Feed | Live game, else newest run alert | Keep score circles. Shrink Court Pulse to one row. Move live alerts below the first post. |
| Games | Live game | List it first. Collapse Start a game to one button that opens the form. |
| Live game | Score and court | Keep Pause visible. Move End and Share into a `⋯` menu. Collapse map and team table. |
| Stat logger | `+1`, `+2`, `+3` | Keep misses and other stats smaller. Move Sub out and Switch team under More. |
| Standings | Your rank and podium | Show Players, Courts, Teams and one metric row. Move court, date and name filters into Filters. |
| Profile | Player card and PPG, RPG, APG | Keep 4 badges and View all. Show 3 posts. |
| Achievements | Next badge to unlock | Compact 2-column tiles. Show description and date on tap. |
| Full stats | Rating | Each match row shows points, result and rating. Tap for the rest. |
| Teams | Your teams and invites | Move Compare Players to its own tab. |
| Events | Event name and join state | On detail, show your pass first. Move pool and prep under their tabs. |
| Market | Photo and price | Already clear. Use shorter placeholder tiles when there is no photo. |
| Court picker | Court name | Let names wrap to 2 lines. Show Verified as a small tick. |
