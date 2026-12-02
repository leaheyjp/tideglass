# Tideglass

An original mobile browser puzzle game: swipe to tilt a glass maze, slide two droplets into their matching drains.
Five handcrafted levels, move counter and target, undo, restart, level select, saved progress.

Static site, no build step for the game itself: `index.html`, `style.css`, `game.css`, `js/`, `assets/`.

The PNG images in `png/` are stored here as base64 text (`png/*.png.b64`) and decoded to `png/*.png` by the
static-site build command:

    for f in png/*.png.b64; do base64 -d "$f" > "${f%.b64}"; done

Controls: swipe, on-screen arrows, or arrow keys / WASD. Z undo, R restart, M mute.
