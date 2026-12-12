# Product-wide issuer freshness after failed refresh — v92

## Finding and coverage

The issuer source cache is shared for an exact product, while its benefit projections are encrypted separately for each held account. A failed refresh must not delete the last known evidence, and a holder whose account did not initiate the fetch must not keep seeing a value as fresh after the source freshness window expires.

The product-wide worker already fans a failed acquisition out to every active private account holding that exact supported product. This regression now verifies that branch end to end: two accounts exist before acquisition, a third reuses the persisted snapshot afterward, and a later HTTP 503 leaves the prior evidence intact while marking the amount schedule stale in all three account records. Personalized applicability remains unknown.

## Verification

- Focused issuer benefit intelligence suite: **83/83**, zero skips.
- Full Node 26.13 unit suite: **645/645**, zero skips.
- No source host, parser confidence threshold, or production release was changed in this follow-up.

## Qualification boundary

This is an encrypted synthetic database regression, not actual household source qualification. The all-in-scope public-source run remains limited: 298/330 attempts succeeded, 2,861/39,006 structured field slots had candidates, 265/267 fresh comparable reward rates are undated, four product variants remain unresolved, and no rule groups are corroborated. Personal applicability is still unknown. Stable production and all nine R0 statuses are unchanged; R1–R3 remain deferred.
