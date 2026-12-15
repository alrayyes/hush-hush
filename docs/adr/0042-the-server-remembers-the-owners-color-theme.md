# 42. The server remembers the owner's color theme

## Status

Accepted. Extends the browser-held theme of the web UI.

## Context

The theme toggle stored its choice in the browser's `localStorage`, so a new
browser, a cleared profile or a private window asked the owner to pick again
([#1335](https://github.com/alrayyes/hush-hush/issues/1335)). The service has
one owner, and one row in `users`.

## Decision

The owner's theme (`light` or `dark`) is a nullable `theme` column on `users`.
`GET /preferences` returns it and `PUT /preferences` sets it, the second
behind a session and a CSRF token. Any other value gets 422. A null means
the owner never chose.

The web UI resolves the theme in this order: the server's value, then
`localStorage`, then `prefers-color-scheme`. The inline script in `app.html`
still sets `data-theme` from `localStorage` before first paint, so a browser
that already holds the choice shows no flash. After sign-in the UI fetches the
preference. A saved value wins and is written back to `localStorage`. With
none saved, the browser's current choice is sent up once. A toggle click saves
in the background.

Both operations carry `x-mcp-excluded`: it is a display setting of the web UI,
not something an agent needs.

## Consequences

- A browser with nothing in `localStorage` paints the system theme first and
  switches once the preference arrives, a short flash. A theme cookie read by
  the server would remove it; that is left for a ticket if it bothers.
- A toggle click made before the preference arrives wins over it.
- A failed save leaves the local choice in place, and the next sign-in
  reconciles it.
- Before sign-in the theme still comes from the browser alone, since the
  server has nothing to say to an unauthenticated visitor.
- A new column, added with `addColumnIfMissing`, so old databases migrate on
  start.
