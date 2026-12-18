# Folio Room

An interactive 3D book-orbit hero for **Folio Room**, a digital library of design books built with Next.js, React, TypeScript, and Tailwind CSS.

<img width="2608" height="1496" alt="Macbook-Air-localhost" src="https://github.com/user-attachments/assets/ba1b8e08-b184-4316-b4e9-e65b25e642a5" />

## Features

- **Pure CSS 3D Hardcovers**: Twelve design books rendered with front cover art, hinge crease, specular sheen, endpaper, interior title page, spine, page edges, and dynamic floor shadows.
- **Spring Physics Orbit**: A single `requestAnimationFrame` loop drives a 4-substep spring system across an arc-length-parameterized superellipse ring with top clearance, cursor tilt, depth parallax, and cursor repel.
- **Drag, Throw & Shuffle**: Drag books and throw them with pointer velocity so they spring back into place, scroll or drag empty space to spin the ring, or click the flipping inline mini book to shuffle the shelf.
- **Focus Reader View**: Click any book to center it, swing open its cover to reveal the endpaper and interior page, step between titles with keyboard arrows, and fly covers into **My Shelf** (`localStorage`).
- **Search & Category Filtering**: Accent-insensitive search (`/`) with highlighted matches and keyboard navigation alongside Typography, Branding, Posters, and Layout category chips, plus an **Orbit / Grid** layout switch.

## Project Structure

- `app/layout.tsx` — Root layout, metadata, and `Inter Tight` / `Inter` font configuration.
- `app/globals.css` — Color tokens, archival paper grain overlay, and CSS 3D book styles.
- `app/page.tsx` — Entry page rendering the interactive hero.
- `components/FolioRoom.tsx` — 3D book stage, spring physics loop, search, focus view, and shelf UI.
- `lib/books.ts` — Catalog metadata, cover URL builder, and search helpers.

## Getting Started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Scripts

- `npm run dev` — Start the Next.js development server.
- `npm run build` — Build the production bundle.
- `npm run start` — Start the production server.
- `npm run lint` — Run ESLint across the codebase.
