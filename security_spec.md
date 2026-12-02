# Security Specification — Puxada Pau Brasil Guarabira

## 1. Roles, Identities, and Trust Boundaries

- **Bootstrapped Admin (`isBootstrappedAdmin`)**: `request.auth != null && request.auth.token.email_verified == true && request.auth.token.email == 'kathyelarmazempbr@gmail.com'`.
- **Admin (`isAdmin`)**: Bootstrapped Admin or user whose UID exists in `/admins/{uid}` (`email_verified == true` for Google admin bootstrap or active admin profile).
- **Staff (`isStaff` / `isStaffWriter`)**: Admin or active, non-blocked `/users/{uid}` with `role in ['ADMINISTRADOR', 'OPERADOR', 'CONSULTA']` (`isStaffWriter` excludes `'CONSULTA'`).
- **Driver (`MOTORISTA`)**: Active, non-blocked `/users/{uid}` linked to a `driverId` and `driverCode`, matching `/drivers/{driverId}.uid == uid`.
- **Blocked / Deactivated User**: Any user with `active == false` or `blocked == true` in `/users/{uid}` (or linked `/drivers/{driverId}.status == 'INATIVO'` or `.blocked == true`). Denied all access across Express API, WebSocket, and Firestore Rules.

## 2. Collection Access Matrix

| Collection | Read (`get` / `list`) | Create | Update | Delete |
| --- | --- | --- | --- | --- |
| `/admins/{userId}` | Owner or Admin (`get`); Bootstrapped Admin (`list`) | Admin only (with `uid == userId`, `request.time`) | Admin only | Never |
| `/users/{userId}` | Owner or Admin (`get`); Bootstrapped Admin or own `uid` (`list`) | Admin OR Owner self-provisioning `role == 'MOTORISTA' && active == true && blocked == false` | Admin (immutable `uid`, `createdAt`) OR Owner updating only `name`/`avatarUrl`/`updatedAt` | Never |
| `/drivers/{driverId}` | Staff or driver whose `uid == request.auth.uid` (`get`/`list` split: list checks `resource.data.uid == request.auth.uid` without `get()`) | Admin OR Owner self-provisioning linked driver record (`uid == request.auth.uid`) | Admin only (immutable `id`, `createdAt`) | Never |
| `/factories/{factoryId}` | Staff or Active User (`get`); Bootstrapped Admin or active doc (`list`) | Admin only | Admin only | Never |
| `/vehicles/{vehicleId}` | Staff or Active User (`get`); Bootstrapped Admin or active doc (`list`) | Admin only | Admin only | Never |
| `/timeOffs/{timeOffId}` | Staff or matching `driverUid`/`driverId` (`get`); Bootstrapped Admin or `resource.data.driverUid == request.auth.uid` (`list`) | Admin only | Admin only | Admin only |
| `/trips/{tripId}` | Staff, `ownerUid`, `driverUid`, or linked `driverId` (`get`); Bootstrapped Admin or `ownerUid`/`driverUid` (`list`) | Staff Writer only (drivers NEVER create trips) | Staff Writer OR active assigned driver following strict sequential status transitions | Admin only |
| `/trips/{tripId}/events/{eventId}` | Staff or parent trip owner/driver (`get`); Bootstrapped Admin or `ownerUid` (`list`) | Active owner/assigned driver or Admin | Never | Never |
| `/occurrences/{occurrenceId}` | Staff or `ownerUid` (`get`); Bootstrapped Admin or `ownerUid` (`list`) | Active User for valid trip (`ownerUid == request.auth.uid`) | Never | Admin only |
| `/auditLogs/{logId}` | Admin (`get`); Bootstrapped Admin (`list`) | Signed-in user with `performedBy == request.auth.uid` | Never | Never |
| `/settings/{settingId}` | Staff or Active User (`get`); `list` denied | Admin only | Admin only | Never |

## 3. Targeted Dirty Dozen Verification Cases

1. **Unauthenticated Access**: Calling `/api/data`, `/api/drivers`, `/api/users`, WebSocket `/ws`, or Firestore reads without credentials -> `401` / Permission Denied.
2. **Cookie CSRF / Origin Mismatch**: Cookie-authenticated `POST`/`PATCH`/`DELETE` from cross-origin without matching `Origin`/`Host` and `X-Requested-With` -> `403`.
3. **Email Spoofing Test**: Unverified email token claiming `kathyelarmazempbr@gmail.com` -> rejected by `isBootstrappedAdmin()` because `request.auth.token.email_verified == true` is required.
4. **Disabled / Blocked User Access**: User with `active: false`, `blocked: true`, or linked driver `status: 'INATIVO'` or `blocked: true` -> rejected on `/api/auth/login`, `/api/auth/firebase-login`, `requireAuth`, `/ws`, and `isActiveUser()` in Firestore rules.
5. **Admin Reset Stale Token Rejection**: After Admin resets user password locally (`passwordResetByAdmin: true`), stale Firebase Email/Password ID token is rejected on `/api/auth/firebase-login`.
6. **Privilege Escalation**: Driver calling `/api/users`, `/api/drivers/provision`, `/api/schedules`, or attempting to set `role: 'ADMINISTRADOR'` or `blocked: false` via `/users/{uid}` update -> `403` / Denied.
7. **Horizontal Driver Isolation**: Driver A attempting to read/assume/advance/add occurrence to Driver B's trip or read Driver B's profile/history/PII -> `403` / Scoped empty/denied.
8. **Sensitive Field Exposure**: API payloads never return `passwordHash` or server signing secrets; client never stores session tokens in `localStorage`/`sessionStorage`.
9. **Atomic Rollback on Provisioning Failure**: Creating a driver when Firebase Auth or server persistence fails cleans up any created Firebase user/doc and leaves zero partial records in `data/logistics-db.json` or Firebase.
10. **Immutable Audit & Events**: `events`, `occurrences` (non-admin), `auditLogs` cannot be modified/tampered with after creation.
11. **Query vs Rule Alignment**: Firestore `list` rules never call `get()` or `exists()`, using `resource.data.driverUid == request.auth.uid` and `resource.data.uid == request.auth.uid`.
12. **Password Overwrite Prevention**: Login and server startup paths never mutate or auto-overwrite existing `passwordHash` records.
