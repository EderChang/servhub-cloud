# BI data semantics

## Scope and identity

- Existing dashboard layout and components are retained. The shop selector can query all shops; project, shop and agent are available as filter/group fields in cards and self-service analysis (up to three dimensions).
- Shops can be associated with an existing HRMS project in shop settings. Row-level project ID/name takes precedence over the shop default. Unmapped rows belong to the explicit unassigned project bucket.
- Shop IDs are authoritative. Agent identities are shop-scoped IDs, falling back to names only when IDs are unavailable. Same-name agents in different shops are not guessed to be the same person.
- Cross-dataset row merging requires compatible shop, project, agent, date and subject dimensions. Rows from the same dataset are never collapsed. This does not deduplicate overlapping whole-file imports; select one dataset when sources overlap.
- Cross-shop card layouts have a separate scope marker from single-shop layouts, anchored to the first configured shop. Deleting that anchor shop also removes its saved layouts.

## Filters

- Field profiling uses actual imported records plus field mappings, not just numeric/string metadata.
- IDs/names/status/category fields and booleans use searchable choices; numeric measures use number inputs; dates use date pickers; notes/contact information/free text use text inputs.
- Small categorical sets are loaded with the schema. Larger sets use server search, with 200 results per request. Project/shop/agent choices display names and retain stable identity values.
- Global filters, card filters, self-service analysis and data exports share the same operators. Numeric formatted strings can compare with number inputs; string identifiers retain leading zeros.
- Options follow shop and dataset scope, but intentionally are not narrowed by other active conditions, so existing selections do not disappear.

## Aggregation

- Counts and amounts default to sum. Rates, ratios, average durations, satisfaction and average order values default to average; explicit card or analysis aggregation remains available.
- Conversion/response rates use consultation/reception counts when present, satisfaction uses rating counts, and order values use order counts. Weighted averages apply only with complete usable weights; otherwise the result is a sample average, not a reconstructed business ratio.
- No sales, attendance or performance facts are synthesized from unrelated HRMS data. Missing project or agent mappings require source data or shop configuration.
- Charts and self-service tables display dimension names while keeping grouping identities stable. Raw exports contain both identity and name columns for reconciliation.

## Verification

Build the backend, then run `pnpm --filter @servhub/backend test:bi` (or `node --test packages/backend/test/bi-data.test.cjs` from the repo root). Tests use an isolated Prisma mock and do not modify business data.
