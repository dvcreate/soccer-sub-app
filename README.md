# Soccer Sub App — Rec Soccer Substitution Manager

A fast, zero-dependency, offline-ready Progressive Web App (PWA) designed for **phones and tablets on the soccer sideline**.

## Features

- **Add & Remove Players**: Add players individually, bulk-paste a roster list, edit names, or remove players at any time — saved automatically in `localStorage`.
- **On Field vs. Bench Lists**: Clean, position-free lists with responsive layouts — stacked with quick `All / On Field / Bench` filter pills on phones, and side-by-side columns on tablets.
- **Dual Live Timers (Phone-Sleep Safe)**:
  - **Since In**: Active playing time since a player last entered the field.
  - **Total Played**: Cumulative playing time across the entire match, plus a subtle playing-time fairness progress bar on each card.
  - All timers are derived from wall-clock timestamps (`Date.now()`), so locking your phone or switching apps never causes drift.
- **Continuous Master Game Clock**: Start/pause the whole game together for halftime, water breaks, or injuries — every on-field player's timer pauses and resumes in lockstep.
- **Quick Swaps & Queued Multi-Subs**:
  - Tap an **On Field** player and a **Bench** player (in either order) to pair an `Out ⇄ In` swap.
  - Confirm immediately for a quick 1-for-1 swap, or stage multiple pairs and hit **Confirm Subs** together at the whistle.
  - Direct **`→ Field`** / **`→ Bench`** buttons handle starting lineups, injuries, or playing short.
  - **Undo** reverses the most recent roster, move, sub, or reset action.
- **Sideline Ready**: High-contrast **Daylight** theme (plus **Dark** mode), Screen Wake Lock while the clock is running, and offline service worker caching.

## Local Preview (No Node.js Required)

Run the built-in PowerShell static server from the repo root:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

Then open:
- App: `http://127.0.0.1:8080/`
- Automated tests: `http://127.0.0.1:8080/tests/test.html`

## Deploy to GitHub Pages (Phone & Tablet Access)

1. Push this repo to `github.com/dvcreate/soccer-sub-app` (`main` branch).
2. In GitHub, open **Settings → Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch** → Branch: `main` / `/ (root)` → **Save**.
4. Open the published HTTPS URL on your phone or tablet and tap **Add to Home Screen** to install Soccer Sub App as an offline-capable app.
