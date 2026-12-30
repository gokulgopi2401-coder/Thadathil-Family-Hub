# THADATHIL Family Hub

Static HTML, CSS and JavaScript family community site with Firebase Authentication, Firestore, Storage and Hosting.

Live Hosting URL: https://thadathil-family-hub.web.app  
Firebase project: `thadathil-family-hub`  
GitHub source: https://github.com/gokulgopi2401-coder/Thadathil-Family-Hub (`main`)

## Firebase data model

- `hubUsers/{uid}`: name, email, phone, `role` and `status` (`pending`, `approved` or `rejected`). This Firestore profile is the source of truth for roles and approval.
- `family/main`: family name, story, theme and Storage paths for its logo and banner.
- `members`, `committees`, `posts`, `meetups`, `programs`, `gallery`: one document per item, with the document ID also used as its `id` field by the UI.
- `finance`: one document per financial entry. Reads and writes are limited by rules to approved committee users and admins.
- Storage objects under `family-media/`: private image uploads. Only approved members can read; only admins can upload or replace.

The app loads shared records from Firestore after it verifies the signed-in profile. It clears in-memory family data on sign-out. The only remaining browser storage is for presentation preferences and dismissal of the admin setup checklist.

## Create and configure Firebase

1. Create a Firebase project and register a Web App.
2. Enable Authentication with Email/Password.
3. Create a Cloud Firestore database. Creating a Firebase Storage bucket currently requires Blaze billing. Storage remains disabled in the public app until that is authorized and a bucket is created.
4. Copy that Web App's config into `firebase-config.js`. Firebase web config is public; rules protect the data.
5. Install the Firebase CLI, log in, and select the project from this folder:

   ```sh
   npm install -g firebase-tools
   firebase login
   firebase use --add
   ```

6. If Storage is enabled, apply bucket CORS so the authenticated Storage SDK can read image bytes in the browser. Replace the project ID and add any custom Hosting domains in the origins list:

   ```json
   [{"origin":["http://localhost:5000","http://127.0.0.1:5000","https://PROJECT_ID.web.app","https://PROJECT_ID.firebaseapp.com"],"method":["GET","POST","PUT","DELETE","HEAD"],"responseHeader":["Content-Type","Authorization","x-goog-resumable"],"maxAgeSeconds":3600}]
   ```

   Save this as `storage.cors.json` outside the public site folder or in a private setup location, then run `gsutil cors set storage.cors.json gs://PROJECT_ID.firebasestorage.app` (use the exact bucket name shown in Firebase Console).

7. Create the first Auth user from the website registration form. In Firebase Console, open Authentication > Users and copy that user's UID. Then open Firestore Database > Data > `hubUsers` > the document whose ID matches the UID, and set `role` to `admin` and `status` to `approved`. If that profile document does not exist yet, create it with the same UID and fields `name`, `email`, `phone`, `role: "admin"`, `status: "approved"`, and `createdAt` (timestamp). This one-time setup must be done by a Firebase project owner or another account with Firestore data access. Afterward, admins can approve registrations in the website. Never let users set their own role from the website.

8. Test locally with `firebase emulators:start` after configuring the Emulator Suite, or serve the folder using Firebase Hosting preview. Then deploy:

   ```sh
   firebase deploy --only firestore:rules,storage
   firebase deploy --only hosting
   ```

## Roles and rules

- Pending registrations have no access to family records. An admin approves or rejects them from the panel.
- Approved members can read family, member, committee, meetup, program and gallery content and private photos.
- Approved committee members and admins can read and write finance entries.
- Firestore and Storage rules enforce permissions using the approved `hubUsers/{uid}` profile. Users can create only their own pending member profile; only an existing admin can update profiles, so users cannot promote themselves.
- Most shared content writes and all photo uploads require an approved profile with `role: "admin"`.

## Existing browser data

Older copies of the site kept records in each browser's `localStorage`. After bootstrapping and signing in as the first admin, the approval panel offers an import when it finds those records and the Firestore hub is empty. It imports family, member, committee, meetup, program, finance and locally stored photos. Public Drive-only gallery links are skipped so they do not become a back door to family photos. Keep a backup of the browser data until you confirm the imported content. Do not put confidential records or photos in public Drive folders.

## Local database and Hosting

On `localhost` or `127.0.0.1`, the site connects to the local Auth, Firestore and Storage emulators. The local demo project ID is `demo-thadathil-family-hub`; it is not a real Firebase project. Start the local stack from this directory:

```sh
firebase emulators:start --project demo-thadathil-family-hub
```

Open the Hosting emulator at `http://127.0.0.1:5000`. Local emulator data is separate from the live family database. The Firebase Emulator Suite uses Auth `9099`, Firestore `8080`, Storage `9199`, Hosting `5000`, and Emulator UI `4000`.

On the public Firebase Hosting domain, the app uses the real Firebase Web App settings from `firebase-config.js`. Only approved family members can read family records; committee members and admins can access finance. Production Storage is currently unprovisioned, so live family photo uploads are disabled. Firestore and Storage rules apply to the local emulators too.

## GitHub deployment

The workflow in `.github/workflows/firebase-hosting.yml` deploys the live Hosting site when `main` is updated. It currently skips deployment until these repository variables exist:

1. Configure Google Workload Identity Federation to trust `gokulgopi2401-coder/Thadathil-Family-Hub` and allow a dedicated deploy service account to deploy Firebase Hosting. Add `FIREBASE_PROJECT_ID=thadathil-family-hub`, `GCP_WORKLOAD_IDENTITY_PROVIDER` (full provider resource name), and `FIREBASE_DEPLOY_SERVICE_ACCOUNT` (service account email) as repository variables.
2. Deploy Firestore rules separately from an authorized local Firebase CLI session with `firebase deploy --only firestore:rules`. Deploy Storage rules with `firebase deploy --only storage` after the bucket exists.

This workflow uses keyless GitHub Actions authentication. It does not put a service-account JSON key in the repository. It deploys Hosting only; it does not deploy rules or modify Auth users. It intentionally skips PR preview sites because Firebase Hosting previews use the project's real backend resources.

Firebase's GitHub integration can also generate a workflow with `firebase init hosting:github`, but that route creates a service-account key secret. This project uses Workload Identity Federation instead. See the [Firebase GitHub integration guide](https://firebase.google.com/docs/hosting/github-integration) and the [Local Emulator Suite setup](https://firebase.google.com/docs/emulator-suite/install_and_configure).
