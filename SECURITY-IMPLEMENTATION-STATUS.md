# Security implementation status

## Live Firebase project

- Project: `thadathil-family-hub`
- Web App configuration is set in `firebase-config.js`.
- Default Standard Firestore database is in Mumbai (`asia-south1`), with deletion protection enabled.
- Firestore rules are deployed.
- Firebase Hosting is live at `https://thadathil-family-hub.web.app`.
- Source is pushed to `https://github.com/gokulgopi2401-coder/Thadathil-Family-Hub` on `main`.
- Local Auth, Firestore and Storage emulators use the isolated `demo-thadathil-family-hub` ID on localhost.

## Committee edit access

- Approved committee members can update family story and basic family information, plus member names, generations and relationships.
- Member private details, profile photos, membership and role management, and non-finance administrative sections remain admin-only.
- These limits are enforced by Firestore rules as well as the interface.

## Before family sign-in is usable

1. Register the first account on the website, then use Firebase Console to set that Auth user's matching `hubUsers/{uid}` Firestore profile to `role: "admin"` and `status: "approved"`. Only a Firebase project owner or account with Firestore data access can do this one-time bootstrap. Email/Password is enabled.
2. Configure the GitHub Workload Identity Federation provider and repository variables. Until they are set, the GitHub Hosting workflow safely skips deployment. A manual Firebase CLI Hosting deploy is available.
3. Storage remains intentionally unprovisioned. New Firebase Storage buckets require Blaze billing. Production photo upload controls stay disabled until billing is authorized and a bucket is created; local emulator photo flow remains available.
4. Test guest, pending, member, committee and admin accounts, including direct Firestore/Storage requests and sign-out after loading data.
5. If legacy records remain in a browser, use the admin import panel while the Firestore hub is empty. Public Drive-only gallery links are skipped.

The Hosting site is publicly reachable, but Firestore rules restrict family data to approved users. Email/Password is enabled; no first admin has been bootstrapped yet.
