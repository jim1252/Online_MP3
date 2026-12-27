// The Search window: finds songs anywhere in the music folder by artist, album, track, genre and year.
// The searching itself is done on the server, in search.py.

// The boxes to type in: [name the server knows it by, label, example shown while it's empty]
const SEARCH_BOXES = [
	['anything', 'Anything', 'Artist, album, track, genre, year or folder'],
	['artist', 'Artist', ''],
	['album', 'Album', ''],
	['title', 'Track', ''],
	['genre', 'Genre', ''],
	['year', 'Year', '1985 or 1980s'],
];
const SEARCH_WAIT = 300;           // milliseconds after the last key press before searching
const SEARCH_CHECK_AGAIN = 3000;   // how often to look again while the server is still reading the music

// What was typed last time, so the window opens where you left off
let last_search = {};

// Open the window. When it's being put back after another window, already_ticked is a list of song
// paths to tick, and note is something to say.
async function open_search(already_ticked = [], note = '') {
	const boxes = make('div', {id: 'search_boxes'});
	const message = make('div', {className: 'where'});
	message.setAttribute('role', 'status');
	const list = make('div', {className: 'list'});
	const body = make('div', {id: 'search_body'});
	const genre_names = make('datalist', {id: 'genre_names'});
	const inputs = {};
	let shown = [];           // the songs in the list
	let total = 0;            // how many were found altogether
	let search_number = 0;    // goes up with every search, to spot answers that arrive too late
	let timer = null;
	let is_open = true;

	for (const [name, text, example] of SEARCH_BOXES) {
		const label = make('label', {}, text);
		const input = make('input', {type: 'text', value: last_search[name] || '', placeholder: example, autocomplete: 'off', maxLength: 200});
		input.oninput = () => search_soon(SEARCH_WAIT);
		input.onkeydown = (event) => {
			if (event.key !== 'Enter') return;
			search_soon(0);
			// Puts a phone's keyboard away so you can see the songs
			input.blur();
		};
		inputs[name] = input;
		label.append(input);
		boxes.append(label);
	}
	// Genre can be typed, or picked from a list of the ones you've got
	inputs.genre.setAttribute('list', 'genre_names');
	body.append(boxes, genre_names, message, list);

	function search_soon(wait) {
		clearTimeout(timer);
		timer = setTimeout(search, wait);
	}

	function ticked() {
		return [...list.querySelectorAll('.song:checked')].map((box) => box.value);
	}

	// Ask the server. start is how many songs to skip: 0 for a new search, more for "Show more".
	async function search(start = 0) {
		clearTimeout(timer);
		search_number++;
		const this_search = search_number;
		last_search = {};
		for (const name in inputs) last_search[name] = inputs[name].value;
		let found;
		try {
			found = await ask_server('api/search?' + new URLSearchParams({...last_search, start: start}));
		} catch (e) {
			if (is_open && this_search === search_number) {
				shown = [];
				list.replaceChildren();
				message.textContent = e.message;
			}
			return;
		}
		// Something else has been typed since, or the window's been closed
		if (!is_open || this_search !== search_number) return;
		const old_ticks = new Set(start ? ticked() : already_ticked);
		already_ticked = [];
		shown = start ? [...shown, ...found.songs] : found.songs;
		total = found.total;
		// A new search starts at the top of the list; "Show more" stays where you'd got to
		const place = start ? list.scrollTop : 0;
		show_found(old_ticks);
		list.scrollTop = place;
		if (note) message.textContent = `${note} \u00b7 ${message.textContent}`;
		note = '';
		if (found.reading) {
			const {done, total: all} = found.reading;
			message.textContent += all ? ` \u00b7 still reading your music (${done} of ${all})` : ' \u00b7 looking for new music';
			check_again();
		}
	}

	// The server is still reading the music, so there may be more to find in a few seconds.
	// Leave the list alone if you've started using it.
	function check_again() {
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (!is_open) return;
			if (ticked().length || list.scrollTop || body.scrollTop || shown.length > 200) check_again();
			else search();
		}, SEARCH_CHECK_AGAIN);
	}

	function show_found(ticks) {
		message.textContent = !total ? 'No songs found' : count_songs(total) + (shown.length < total ? ` \u00b7 showing the first ${shown.length}` : '');
		list.replaceChildren();
		if (shown.length > 1) {
			const label = make('label');
			const all = make('input', {type: 'checkbox'});
			all.onchange = () => {
				for (const box of list.querySelectorAll('.song')) box.checked = all.checked;
			};
			label.append(all, make('b', {}, shown.length < total ? `Tick the ${shown.length} shown` : 'Tick them all'));
			list.append(label);
		}
		for (const song of shown) list.append(found_row(song, ticks.has(song.path)));
		if (shown.length < total) {
			const more = make('button', {className: 'show_more'}, 'Show more');
			more.onclick = () => {
				more.disabled = true;
				search(shown.length);
			};
			list.append(more);
		}
	}

	// One song: a tick box, its details and a play button
	function found_row(song, is_ticked) {
		const row = make('div', {className: 'found'});
		const label = make('label');
		const names = make('div', {className: 'names'});
		const details = [song.artist, song.album, song.year, song.genre === 'None' ? '' : song.genre];
		names.append(make('div', {}, song.title), make('div', {className: 'small'}, details.filter(Boolean).join(' \u00b7 ')));
		label.append(make('input', {type: 'checkbox', className: 'song', value: song.path, checked: is_ticked}),
			names, make('span', {}, short_time(song.length)));
		const play = make('button', {title: 'Play now'}, '\u25b6');
		play.setAttribute('aria-label', `Play ${song.title}`);
		play.onclick = () => add([song.path], true);
		row.append(label, play);
		return row;
	}

	function untick() {
		for (const box of list.querySelectorAll('input:checked')) box.checked = false;
	}

	// Add songs to the playlist on screen, and maybe play the first one. The window stays open.
	async function add(paths, play) {
		try {
			message.textContent = await add_found_songs(paths, play);
			if (!play) untick();
		} catch (e) {
			message.textContent = e.message;
		}
	}

	// These two are the buttons along the bottom. They don't give back an answer, so the window stays open.
	function add_ticked() {
		const paths = ticked();
		if (paths.length) add(paths, false);
		else message.textContent = 'Tick some songs first';
	}

	function add_ticked_to_saved() {
		const paths = ticked();
		if (!paths.length) {
			message.textContent = 'Tick some songs first';
			return;
		}
		const save_in = async (name) => {
			try {
				const answer = await ask_server('api/playlist/add', {name: name, songs: paths});
				const already = paths.length - answer.added;
				message.textContent = `Added ${count_songs(answer.added)} to ${name}` + (already ? ` (${already} already in it)` : '');
				untick();
				return true;
			} catch (e) {
				message.textContent = e.message;
				return false;
			}
		};
		const save_in_new = async () => {
			// Asking for a name takes the place of this window, so put it back afterwards
			const name = await ask_text('New Playlist', `Name for a new playlist with ${count_songs(paths.length)} in it:`, 'Make it', {maxLength: 100});
			const added = name !== null && await save_in(name);
			open_search(added ? [] : paths, name === null ? '' : message.textContent);
		};
		show_menu(async () => {
			const names = (await ask_server('api/playlists').catch(() => ({names: []}))).names;
			// The one that's open is left out, as its songs on screen wouldn't match the file any more
			const items = names.filter((name) => name !== playlist_file).map((name) => ({label: name, action: () => save_in(name)}));
			return [...items, items.length ? null : undefined, {label: 'New playlist...', action: save_in_new}].filter((item) => item !== undefined);
		}, innerWidth / 2 - 95, innerHeight / 3);
	}

	const closed = show_window('Search', [body], [
		['Close', null],
		['Add to a saved playlist...', add_ticked_to_saved],
		['Add to this playlist', add_ticked],
	]);
	closed.then(() => {
		is_open = false;
		clearTimeout(timer);
	});
	inputs.anything.focus();
	inputs.anything.select();
	search();
	try {
		const answer = await ask_server('api/genres');
		genre_names.replaceChildren(...answer.genres.map((name) => make('option', {value: name})));
	} catch (e) {
		// Genres can still be typed in
	}
}

// Add songs that were found to the playlist on screen, leaving out ones that are already in it.
// With 'play', the first one is played too. Gives back a message saying what happened.
async function add_found_songs(paths, play) {
	const already = new Set(songs.map((song) => song.path));
	const new_songs = await get_details(paths.filter((path) => !already.has(path)), 'Adding songs');
	if (new_songs.length) {
		songs.push(...new_songs);
		mark_changed();
		refresh_playlist();
		if (!selected) select(songs[0]);
	}
	if (play) {
		const song = songs.find((song) => song.path === paths[0]);
		if (!song) return 'That song could not be found';
		play_song(song);
		return `Playing ${song.title}`;
	}
	const skipped = paths.filter((path) => already.has(path)).length;
	const text = `Added ${count_songs(new_songs.length)}` + (skipped ? ` (${skipped} already in the playlist)` : '');
	set_status(text);
	return text;
}
