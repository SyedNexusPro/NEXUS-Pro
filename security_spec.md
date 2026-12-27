# Security Specification — NEXUS Live Signal Terminal

## 1. Data Invariants
- Every document in `paperTrades`, `paperTrades/{tradeId}/events`, `forwardObservations`, and `exitPolicies` must carry an `ownerId` strictly matching `request.auth.uid` of a verified user (`email_verified == true`).
- `paperTrades/{tradeId}/events/{eventId}` cannot exist without an existing parent `paperTrades/{tradeId}` owned by the same `request.auth.uid`.
- Once a `paperTrades` document reaches `status == 'CLOSED'`, no client update may reopen or mutate its outcome fields.
- Once a `forwardObservations` document reaches `outcomeLabel != 'OPEN'`, no client update may modify its outcome or features.
- All document IDs are restricted to `^[a-zA-Z0-9_\-]+$` and length `<= 128`.
- All strings and arrays enforce strict size bounds; no shadow fields are permitted (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).
- Server timestamps (`request.time`) are enforced for `createdAt`, `updatedAt`, and `closedAt`.

## 2. Adversarial Test Matrix ("Dirty Dozen")
1. **Unauthenticated read/write** on `paperTrades` -> `PERMISSION_DENIED`.
2. **Identity spoofing**: creating a `paperTrade` with `ownerId` set to another UID -> `PERMISSION_DENIED`.
3. **Unverified email write**: creating a trade with `email_verified: false` -> `PERMISSION_DENIED`.
4. **Shadow field injection**: adding `isAdmin: true` or `realOrderExecuted: true` on `paperTrade` create -> `PERMISSION_DENIED`.
5. **ID poisoning**: creating a document with a 200-char ID or invalid characters -> `PERMISSION_DENIED`.
6. **Value poisoning**: setting `entryHealthScore: 500` or negative `notionalUsd` -> `PERMISSION_DENIED`.
7. **Orphaned event**: creating `paperTrades/missingId/events/e1` when parent does not exist -> `PERMISSION_DENIED`.
8. **Cross-user list query**: querying `paperTrades` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
9. **Terminal state reopen**: updating a `CLOSED` `paperTrade` back to `OPEN` -> `PERMISSION_DENIED`.
10. **Immutable field tampering**: modifying `ownerId`, `createdAt`, or `entryPrice` on update -> `PERMISSION_DENIED`.
11. **Client-forged timestamp**: submitting a past/future `createdAt` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
12. **Policy hijack**: writing to `exitPolicies/{otherUserId}` -> `PERMISSION_DENIED`.
