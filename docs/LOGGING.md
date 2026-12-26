# Logging (developers only)

Added 26 Dec 2026. Everything here is for developers watching for problems. None of it is
shown in the website or the office app.

## 1. Server functions → Google Cloud Logging

Every Cloud Function logs through `firebase/functions/src/logging/log.ts`:

| What | Level | Fields |
|---|---|---|
| A call that worked | INFO | `kind:"activity"`, `fn`, `uid`, `email`, `ms`, `input`, `result` |
| A call refused (bad input, no permission, not found…) | WARNING | same + `error.code`, `error.message` |
| A call that broke | ERROR | same + `error.stack` |
| Access refused by a role/right check | WARNING | `kind:"access"`, `fn`, `uid`, `role`, `status`, `needed` |
| Firestore triggers / scheduled jobs | INFO / ERROR | `kind:"trigger"` or `"schedule"`, `fn`, `ms`, `error` |

Passwords, keys and tokens are replaced with `[hidden]`; long lists are cut to 10 items
with a count. New functions get this automatically as long as they import `onCall`
(and `onDocumentWritten`, `onSchedule`) from `logging/log` instead of `firebase-functions`.

**Where:** Google Cloud console → Logging → Logs Explorer, project `techno-fluid`
(or Firebase console → Functions → Logs). Useful searches:

```
severity>=ERROR
jsonPayload.fn="placeOrder"
jsonPayload.uid="<user id>"
jsonPayload.kind="access"
jsonPayload.kind="activity" AND jsonPayload.email="someone@example.com"
```

Locally the emulator prints the same lines in its terminal.

## 2. Website and office app errors → Firestore `clientLogs`

Both apps send their errors (failed server calls, crashed screens, uncaught errors) with
`logError()` (`frontend/lib/log.ts`, `office/desktop/src/renderer/src/lib/log.ts`).
Each entry: `app` (website/office), `level`, `message`, `context`, `detail`, `stack`,
`page`, `uid`, `appVersion` (office), `userAgent`, `at`.

- Only signed-in users can write, only their own `uid`, fixed small shape
  (`firestore.rules`). Nobody can read, change or delete entries from an app.
- The same error is sent at most once a minute, and at most 20 entries a minute per user.
- **Where:** Firebase console → Firestore → `clientLogs` (sort by `at`).
- Entries carry `expireAt` (30 days). To have Firestore delete old entries automatically,
  turn on a TTL policy once: Firestore → TTL → collection `clientLogs`, field `expireAt`.

## 3. Office desktop background process → a file on the computer

`office/desktop/src/main/log.ts` writes start-up details and crashes of the app's
background process to `main.log` in the app's logs folder (Windows:
`%APPDATA%\<app name>\logs\main.log`), up to about 2 MB plus one older file.
