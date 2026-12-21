# Business Rules Specification (authoritative)

> **Version**: 1.0 — 2026-10-12 — Owner-confirmed decisions.
> Precedence: owner decisions in this file override any conflicting assumption in older
> docs or code comments. Anything marked **OPEN** is undecided — do not invent behavior for it.
> Supersedes the rules discussion in `PROJECT_ARCHITECTURE_AND_BUSINESS_LOGIC.md` (frozen audit snapshot).

## 1. Order outcomes and financial eligibility

| Status | Meaning | Settlement? | Collection used | Commissions |
|---|---|---|---|---|
| FULL (OK) | Delivered and fully collected | Yes | Actual `collectedAmount`; **if missing → review flag, counted as 0 (never silent COD)** | Fixed company + courier |
| PARTIAL (OK) | Partially delivered | Yes | Actual collected only | Fixed company + courier |
| SHIPPING_ONLY (OK) | Only shipping fee collected | Yes | Actual collected only | Fixed company + courier |
| EXCHANGE (OK) | Exchange completed | Yes | Actual collected; **negatives valid** (courier pays customer) | Fixed company + courier |
| CR | Courier visited, customer refused, paid nothing | Yes | Actual collected (usually 0) | Fixed company + courier **even at zero** |
| CANCELLED | Phone cancel before any visit | **No** — never commissionable | Excluded from collection totals | None |
| Other (BL/OD/POSTPONED/FOLLOW/...) | Pre-delivery workflow | No | — | None |

- CR and CANCELLED are **never equivalent**.
- `null` collection is not zero: unknown stays unknown and is flagged; explicit `0` is a recorded fact.
- Negative money is valid where recorded (exchange payouts); it must survive imports, storage, calculation, settlement, reports, and exports unchanged.

## 2. Formulas (fixed)

- `companyDue = collectedTotal − companyCommissionTotal` (negatives preserved, never clamped).
- `officeNet = companyCommissionTotal − courierPayoutsTotal` (negatives preserved).
- Commissions are fixed EGP amounts per eligible order, never percentages. Order-level overrides win, including explicit `0` (nullish semantics only).
- Rounding: half-up to 2 decimals at each aggregation step (`round2`); money inputs must be finite numbers.

## 3. Courier attribution

- Commission belongs to the courier recorded at the OK/CR transition (`deliveredBy*` snapshot, refreshed on every explicit OK/CR transition while unsettled).
- Later reassignment never moves it silently. Missing courier → flagged for review, never invented.
- Historical rows backfilled from current assignment are best-effort (documented, not verified).

## 4. Settlement (per sheet + company)

- One atomic record per (sheet, company); multi-sheet batches are **per-sheet atomic** (one sheet's failure never rolls back another, each reported independently).
- Duplicate closure impossible: NULL-safe unique scope + in-transaction re-read + updated-row-count check (`409 STALE_PREVIEW` on drift).
- Closed records are immutable snapshots: totals + per-order finance snapshot + courier shares + `previousStatus` origin + `rulesVersion`. Rate changes never rewrite them.
- Settled orders flip OK/CR → COLLECTED (origin preserved). Direct `COLLECTED` assignment is forbidden on every write path.

## 5. Returns (physical, separate from money)

- Eligibility ≠ actual return. Eligibility is read-only; only explicit selection creates a `Pending` transaction (max one active per order; history kept).
- Reasons: FOLLOW_OVER_3_DAYS (from the actual follow-entry event only, never auto-created), SHIPPING_ONLY, PARTIAL, EXCHANGE, CR (including settled-CR), CANCEL_SHIPMENT.
- Completing a return flips the original order only; **never reverses or touches a closed settlement**.

## 6. CR/CANCELLED re-delivery (deliberate operation only)

- CR and CANCELLED **must not** return to delivery (OK/OD) via ordinary status update, bulk update, import, or sheet assignment.
- Re-delivery uses one explicit validated operation: `POST /api/orders/:id/reactivate` → `OD` (requires a courier) or `BL`; clears the deliverer snapshot, keeps history via timeline.
- Non-delivery moves (FOLLOW, POSTPONED) stay allowed through normal paths. Returns flow for CR/CANCELLED stays as-is.

## 7. Dates

- **Delivery accounting and statistics use the actual delivery date** (`deliveredAt`, Cairo day boundaries). It is recorded server-side on every OK/CR transition; historical rows are backfilled once from explicit OK/CR transition events only — never fabricated; rows that cannot be dated go to an explicit review bucket, never into a guessed day.
- **Shipment screens keep shipping dates**: intake, search, pickup/import, dashboard intake counts, archive filters, settlement scoping (sheet-based, dateless).

## 8. Courier ledger (PROPOSED — pending approval, not implemented)

- Read side: counts + earned (from closed settlements first, open eligible second) per courier per period.
- Payments: append-only immutable records (courier, amount, date, note, author); no editing, no deletion, no reversal, no order-linking (avoids double counting): `owed = earned − paid`.
- OPEN: payment-allocation semantics, reversals/corrections policy, and where "paid" comes from.

## 9. Amount validation

- `collectedAmount`: any finite number (negatives allowed for exchange); required > 0 for PARTIAL/SHIPPING_ONLY UI flows.
- `codAmount`, company/courier commissions: non-negative finite numbers.
- All money inputs must be finite (NaN/Infinity rejected).

## 10. Modes and parity

- Server is authoritative; local mode mirrors the same rules with parity tests. Reports in both modes share formulas, denominators, and review-bucket semantics.

## 11. Open questions log

- OQ1: CANCELLED with real collection — reject, flag, or leave? (Current: silently excluded.)
- OQ2: FULL-missing-collection counted as 0 + review (implemented judgment call — confirm or change to COD-with-flag?).
- OQ3: Ledger (§8) approval + paid-data source + correction policy.
- OQ4: Cancelled-count display in delivery-date reports (always 0 by construction — drop the column or keep?).
- OQ5: Legacy `archive_orders`/`sync_logs` tables — keep or remove?
- OQ6: Performance rate denominators — confirmed as documented?
