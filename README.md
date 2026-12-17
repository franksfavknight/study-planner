# Study Planner — starter

This is the first milestone: Firebase email/password authentication, login, registration, password reset, Remember me, logout, and light/dark theme switching.

## Files
- `index.html` — page structure
- `style.css` — responsive styling
- `app.js` — Firebase Authentication and UI behaviour

## Firebase prerequisites
1. Create a Firebase project and register a Web app.
2. Enable Authentication → Sign-in method → Email/Password.
3. Create a Cloud Firestore database in production mode.
4. Publish the Firestore rules supplied separately in the project conversation.

## Important
- The Firebase web config is intended for client-side use. Do not put service-account credentials or private keys in this repository.
- The app uses Firebase Authentication persistence:
  - Remember me checked: browser local persistence.
  - Remember me unchecked: browser session persistence.
- This starter does not yet read or write Firestore data. That is the next milestone.
- GitHub Pages serves static files. Firebase handles authentication and cloud data.
