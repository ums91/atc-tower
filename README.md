# ATC Tower — Airport Control

A browser-based air-traffic-control management game built with Phaser 3, TypeScript and Vite. The first training airport is inspired by Srinagar International Airport (SXR).

## Play

Once GitHub Pages is enabled and the deployment workflow succeeds:

https://ums91.github.io/atc-tower/

## Controls

1. Select an aircraft on the map or in the Traffic Sequence list.
2. Drag across the airport map to draw a route. Release on the runway to submit it.
3. Arrivals must be routed to the runway; after landing, they taxi to the terminal.
4. Departures taxi to the runway and continue their takeoff roll automatically.
5. Use **Auto Route to Runway** for a suggested route.
6. Inject traffic, pause the simulation, or reset the shift using the tower controls.

## Gameplay

- Manage arriving and departing aircraft.
- Monitor aircraft separation and avoid conflicts.
- Earn points for safe arrivals and departures.
- Traffic is injected gradually, with a maximum of ten active aircraft.
- A collision ends the current shift; reset to start again.

## Development

Requirements: Node.js 20+.

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
npm run preview
```

## Deployment

GitHub Actions builds the Vite app and deploys the `dist` directory to GitHub Pages on every push to `main`.

If this is the first deployment, open **Settings → Pages** in the repository and set **Build and deployment → Source** to **GitHub Actions**.

> ATC Tower is an arcade-style training game, not a certified aviation tool. It does not model real aircraft performance, navigation procedures, separation standards or operational clearances.
