# Security implementation status

## Live Firebase project

- Project: `thadathil-family-hub`
- Web App configuration is set in `firebase-config.js`.
- Default Standard Firestore database is in Mumbai (`asia-south1`), with deletion protection enabled.
- Firestore rules are deployed.
- Firebase Hosting is live at `https://thadathil-family-hub.web.app`.
- Source is pushed to `https://github.com/gokulgopi2401-coder/Thadathil-Family-Hub` on `main`.
- Local Auth, Firestore and Storage emulators use the isolated `demo-thadathil-family-hub` ID on localhost.

## Before family sign-in is usable

1. Enable the Email/Password provider in Firebase Authentication.
2. Bootstrap the first admin with a trusted Firebase Admin SDK environment and refresh its token.
3. Configure the GitHub Workload Identity Federation provider and repository variables. Until they are set, the GitHub Hosting workflow safely skips deployment. A manual Firebase CLI Hosting deploy is available.
4. Storage remains intentionally unprovisioned. New Firebase Storage buckets require Blaze billing. Production photo upload controls stay disabled until billing is authorized and a bucket is created; local emulator photo flow remains available.
5. Test guest, pending, member, committee and admin accounts, including direct Firestore/Storage requests and sign-out after loading data.
6. If legacy records remain in a browser, use the admin import panel while the Firestore hub is empty. Public Drive-only gallery links are skipped.

The Hosting site is publicly reachable, but Firestore rules restrict family data to approved users. No authentication provider or first admin has been configured yet.
