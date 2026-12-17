STUDY PLANNER — UPDATED SOURCE PACKAGE

Files
- index.html: application markup
- style.css: application styling
- app.js: Firebase authentication, existing study planner features, private Notes and shared Resources editor
- firestore.rules: Firestore access rules

Notes
- Notes are stored in the notes collection. Each record has ownerUid and is readable/writable only by that account.
- Each note supports bold, italic, underline, headings, ordered/unordered lists and HTTP(S) hyperlinks.
- Resources is a single shared rich-text document at /sharedResources/main.
- All signed-in users can read the shared document. Only the configured owner UID can create, edit or delete it.
- No Firebase Storage or image upload functionality is used.

Deploy
1. Back up the current repository files.
2. Replace index.html, style.css and app.js with these files and commit/push to the GitHub Pages repository.
3. In Firebase Console → Firestore Database → Rules, replace the rules with firestore.rules and Publish.
4. Confirm Firebase Authentication → Settings → Authorized domains includes franksfavknight.github.io.
5. Open the site and sign in. The owner UID configured in app.js and firestore.rules is Lf6ThTeQzvfDlgSs5sfqgTejOQy2.

Compatibility
- Existing Notes documents with the older plain-text `content` field remain editable; new saves also write `contentHtml`.
- The old per-user `resources` collection is left intact but is no longer the Resources page. The Resources page now uses sharedResources/main.

Checks performed on this package are static/syntax/package checks only. Live Firebase and browser deployment testing must be done in the deployed project.
