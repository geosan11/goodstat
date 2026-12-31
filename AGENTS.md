# goodStat — Nigeria-wide positioning

**Product**: Basketball tournament platform for Nigeria — registration, bracket management, gate/snack scanning, live standings, merchandise.

**Enter-once data flow**:
1. Profile → Team → Roster → Registration → Bracket → Player Card → QR Pass → Scanner → Standings
2. Single source of truth per entity; no duplicate entry.

**Organizer editable settings** (through app, never code/SQL):
- Division entry fee per division (paid amount locked, unpaid null snapshot charges current fee, priced snapshot wins, blank preserves, 0 = free)
- Roster min/max (1–20 / 1–30, max ≥ min, coach counts toward cap toggle)
- Team cap (2–128), prize share (0–100), ticket prices/caps, max tickets/order (1–100)
- Registration closes at, roster locks at timestamps

**Bracket**: fills only from paid teams. Gate scan once, snack scan once.

**Colours**: Black #131313, Red #E53D3A, White #FFFFFF
**Fonts target**: Clash Display, Satoshi, Space Grotesk
**Icons target**: Phosphor Bold, Fill active, Duotone feature, custom basketball icons

**Supabase CLI**: Connected locally, read-only allowlist, writes need explicit approval, never print secrets.

**Migration workflow**: preflight → baseline check → dry-run → approval → apply DB first → verify → push → deploy → smoke test
**Payment workflow**: server verification, webhook idempotency, free checkout idempotency, concurrency & cap checks

**Speed rules**:
- Checklist first, update as you go
- Grep/pinpoint reads only; batch independent checks
- Background only independent work; collect before report
- Fast-fail order: tsc + oxlint parallel → targeted tests → full suite last
- Parallel checks write separate logs, capture exit codes
- Don't rerun proven checks for same HEAD/files
- Evidence: file:line, command output, test name

**Evidence report format**: checklist → table → file:line → tests → verdict

**Known failures**: check docs/KNOWN_FAILURES.md before full UI suite
