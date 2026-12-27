# Online MP3 - notes for Claude

James's MP3 player as a web page, run on his Ubuntu home server ("homeserver"). It's the web version of
https://github.com/jim1252/MP3_Player (Tkinter + pygame). The two are separate: don't change that one from here.

## About James
- Can get by in Python and is better at reading it than writing it. Keep code plain and well
  commented, explain changes in everyday language, and avoid clever tricks.
- The code is indented with **tabs** - keep it that way.
- The server also runs his work app (Flightdeck, in Podman, on ports 80 and 443). Leave it alone.

## Files
- `app.py` - Flask + waitress. Only answers requests; the work is in the next two.
- `library.py` - paths, tags, SQLite, playlists, album art. Anything the person should be told about
  is a `PlayerError`, which reaches the page as `{"error": ...}`.
- `convert.py` - makes an MP3 copy (in `converted/`) of songs browsers can't play: WMA, MP2, Apple Lossless.
- `search.py` - fills the `tags` table for the whole library in a background thread, and searches a copy
  of it kept in memory (`catalogue`).
- `visualiser.py` - decodes a song with ffmpeg and works out the bars. Same sums as MP3_Player's.
- `themes.py` - copied from MP3_Player. `make_icons.py` draws the buttons (only run it
  when a theme changes).
- `templates/index.html`, `static/style.css` - the page. Theme colours are CSS variables.
- `static/player.js` - the player. Function names match MP3_Dev.py where possible.
- `static/windows.js` - `ask_server()`, menus, pop-up windows, the Add Songs window.
- `static/search.js` - the Search window.
- `static/visualiser.js` - draws the bars and specks.

## Worth knowing
- Songs are known by their path inside the music folder, with `/`. `full_path()` stops anything
  reaching outside it - every path from the page must go through it (or `song_file()`).
- Every address in the page is relative (no `/` at the start), so it works at `:8130/` and `/mp3/`.
- Sound uses a plain `<audio>` element, not Web Audio, so phones keep playing with the screen off.
  That's why the bars are worked out on the server. Keep it that way.
- Android mutes Chrome if there's any gap in the sound while the screen is off (songs play silently with
  the time still going up). `keep_android_awake()` plays `static/quiet.mp3` alongside to prevent that. It
  must keep going between songs, and only stop when the music is paused or stopped.
- `play_song(entry, start)` is the one place songs get started. `songs` is a list of entries;
  `current` and `selected` point at entries, not positions, so moving songs about is safe.
- Shared data (history, playlists) is on the server; per-device state is in localStorage
  (`remember_state()` / `restore_state()`).
- Text goes on the page with `textContent`, never `innerHTML` - tags can have anything in them.
- Each kind of file has its own tag names: `TAG_CODES` in `library.py`. To add a kind, add it there, to
  `SONG_KINDS`, and to `SOUND_TYPES` in `app.py` or `needs_converting()`.
- `tags` in the database is a cache of each file's tags, checked by date and size. Search uses it.
- There's only one pop-up window (`#dialog`): opening another one replaces it. That's why Search remembers
  what was typed and ticked, so it can be put back.

## Working on it
- Make changes on a new branch and open a pull request for James to try before he merges it.
