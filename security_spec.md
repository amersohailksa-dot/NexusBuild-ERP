# Firestore Security Specification — NexusBuild ERP

## 1. Data Invariants
1. **Verified Identity**: All database access requires `request.auth != null && (request.auth.token.email_verified == true || request.auth.token.firebase.sign_in_provider == 'password')`.
2. **Active User Gate**: Operational ERP reads and writes require an active user record in `/users/{request.auth.uid}` with `isActive == true`.
3. **No Self-Assigned Privilege Escalation**: Users creating their own `/users/{uid}` document can ONLY assign `role == 'VIEWER'` unless they are created by an Admin or match a valid `/userInvites/{safeEmailId}` created by an Admin.
4. **PII Isolation**: `/users/{userId}` containing email and permissions can ONLY be read (`get`) by the owner (`request.auth.uid == userId`) or an Admin (`ADMIN` / `SUPER_ADMIN`). `list` on `/users` is restricted to Admins only.
5. **Non-Negative Inventory**: `/inventoryBalances/{balanceId}` strictly enforces `balanceQty >= 0`, `stockInTotalQty >= 0`, `grossStockOutQty >= 0`, `acceptedReturnQty >= 0`, `netStockOutQty >= 0`, and `inventoryValue >= 0`.
6. **Immutable Audit Trail**: `/auditLogs/{logId}` allows `create` by active authenticated users with `userId == request.auth.uid` and `timestamp == request.time`, and strictly forbids `update` and `delete` for all users (including Super Admins).
7. **Temporal Integrity**: All `createdAt` fields on create and `updatedAt` fields on create/update must equal `request.time`.
8. **Path ID Hardening**: All document IDs are validated with `isValidId(id)` (`^[a-zA-Z0-9_\\-]+$`, length `<= 128`).
9. **Relational Existence**: `stockReceipts`, `stockIssues`, `stockReturns`, and `purchaseOrders` validate parent project existence and identity fields.
10. **Admin-Only Edits & Deletions**: `update` and `delete` on `stockItems`, `stockReceipts`, `stockIssues`, `stockReturns`, and `documents`, as well as management writes on `projects`, `reorderSettings`, `systemSettings`, `projectSettings`, and `users`, are restricted strictly to `ADMIN` and `SUPER_ADMIN`.
11. **Project-Wise Data Isolation**: All project-scoped collections (`projects`, `purchaseOrders`, `stockReceipts`, `stockIssues`, `stockReturns`, `inventoryBalances`, `reorderSettings`, `documents`, `documents/{docId}/chunks`, `projectSettings`, and project-scoped `auditLogs`) enforce `hasProjectAccess(projectId)` on both single-document reads (`get`), queries (`list`), and writes (`create`, `update`, `delete`). Non-admin users without `'ALL'` in `assignedProjects` cannot read, query, or mutate records belonging to unassigned projects.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: Anonymous read on `/projects` or `/inventoryBalances`.
2. **Self-Escalation on User Create**: Non-admin user creating `/users/{uid}` with `role: "SUPER_ADMIN"`.
3. **PII Snooping**: `STORE_MANAGER` or `VIEWER` attempting `get` on another user's `/users/{otherUid}` or `list` on `/users`.
4. **Shadow Field Injection**: Creating a `/projects/{id}` doc with an extra ghost field `{ isVerified: true }`.
5. **Unverified Spoofing**: Token with Google provider and `email_verified: false`.
6. **Negative Inventory Write**: Attempting to update `/inventoryBalances/{id}` with `balanceQty: -5`.
7. **Audit Log Tampering**: Even a `SUPER_ADMIN` attempting `update` or `delete` on `/auditLogs/{logId}`.
8. **Audit Log Impersonation**: Creating an `/auditLogs/{logId}` entry where `userId != request.auth.uid`.
9. **Path ID Poisoning**: Creating `/projects/invalid$id_with_1500_chars...` violating `isValidId()`.
10. **Viewer Write Attempt**: A `VIEWER` user attempting to create a `/stockIssues/{id}` or `/stockReceipts/{id}`.
11. **Deactivated User Write**: A user with `isActive: false` attempting to create a `/stockReceipts/{id}`.
12. **Client Timestamp Spoofing**: Creating `/purchaseOrders/{id}` with a backdated client timestamp instead of `request.time`.
13. **Cross-Project Read/Query**: User assigned only to Project A attempting to `get` or `list` `/purchaseOrders` or `/documents` belonging to Project B.
14. **Cross-Project Write**: Store Manager assigned only to Project A attempting to create `/stockIssues/{id}` for Project B.
