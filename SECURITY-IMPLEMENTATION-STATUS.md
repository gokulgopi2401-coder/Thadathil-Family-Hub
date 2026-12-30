# Security implementation status

## Implemented in source

- Firebase Email/Password sign-in, pending registration, password reset and admin approval UI.
- Approved-user check before Firestore family data is loaded; in-memory family data is cleared on sign-out.
- Firestore-backed family, member, committee, post, meetup, program, gallery and finance records.
- Firebase Storage photo flow is implemented and emulator-ready. Production uploads are disabled until billing is authorized and the live bucket exists; photo reads use the authenticated Storage SDK rather than public download URLs.
- Firestore rules restrict family content to approved reads and admin writes; finance access is restricted to approved committee members and admins.
- Storage rules restrict reads to approved members and uploads to admins.
- Hosting security headers and static asset cache headers.
- Admin role management, access revocation and local legacy data import when Firestore is empty.

## Required before production

1. Set the real Firebase Web App configuration in `firebase-config.js`.
2. Enable Email/Password Authentication, Firestore and Storage.
3. Configure Storage bucket CORS for the final Hosting origins (instructions in `README.md`).
4. Bootstrap the first administrator through a trusted Firebase Admin SDK environment and refresh that account's token.
5. Deploy the Firestore and Storage rules and Hosting configuration to the intended project.
6. Test guest, pending, member, committee and admin accounts, including direct Firestore/Storage requests and sign-out in a browser with previously loaded data.
7. Use the admin import panel for legacy records still present in a browser, then confirm the migrated family data and photos. Public Drive-only gallery links are skipped.

The source is not deploy-ready until the Firebase project, Web App config, bucket CORS and first admin are configured. The family has not yet supplied a project configuration, so no credentials or project ID are included here.
