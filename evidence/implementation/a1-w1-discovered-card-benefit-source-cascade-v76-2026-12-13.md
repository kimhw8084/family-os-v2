# Automatic discovered-card to benefit and bonus preparation cascade, v76

The persisted integration regression starts from one owner-authorized synthetic transaction observation naming a catalog product. The transaction reconciler creates one private card candidate while leaving the product and account terms unconfirmed. On the next issuer-worker tick, the worker creates every missing private benefit draft and one community welcome-offer reference. It leaves the offer acceptance unknown and does not invent start or end dates. The following tick fetches an allowlisted source using `credentials: omit` and `redirect: manual`, persists the source snapshot, and links the source projection to the matching benefit draft.

The regression then replays the same response bytes. The worker reports no source content change, keeps one source snapshot and the original benefit-record count, and leaves the card lifecycle `discovered` with product status `observed_unconfirmed`.

This test demonstrates an automatic software chain with synthetic transaction and source fixtures. It does not qualify Plaid authorization, actual card discovery precision, live issuer-source accuracy, account-specific eligibility, owner effort, or household savings. No financial or merchant action was submitted.
