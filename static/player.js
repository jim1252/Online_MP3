// The player. This runs in the browser, so the music comes out of whichever phone, tablet or
// computer the page is open on. It follows MP3_Dev.py in MP3_Player, with the same names for
// things where possible.
//
// What's kept where:
//   on the server     - songs, playlists, play counts, star ratings (shared by every device)
//   on each device    - volume, theme, shuffle, repeat, and what was playing (see remember_state)

const audio = $('audio');

// The songs in the playlist, in order. Each one is an entry with everything about the song:
//   {path, title, artist, album, track, year, length, plays, last_played, rating, ..., row}
// 'row' is its row in the table on screen. The same song can be in the list twice, as two entries.
let songs = [];
let current = null;           // the entry that's loaded (null = nothing yet)
let selected = null;          // the entry with the red bar on it
let stopped = true;
let resume_at = 0;            // seconds into the selected song to start from, after reopening the page

let playlist_file = '';       // name of the saved playlist that's open ('' = not saved yet)
let auto_playlist_name = '';  // name of the auto playlist on screen ('' = it isn't one)
let playlist_changed = false; // changed since it was last saved?
let sort_column = '';
let sort_reverse = false;
let last_folder = '';         // where Add Songs opens

let shuffle = false;
const REPEAT_OFF = 0, REPEAT_SONG = 1, REPEAT_ALL = 2;
const REPEAT_LABELS = ['Repeat: Off', 'Repeat: Song', 'Repeat: All'];
const REPEAT_PICTURES = ['repeat_off', 'repeat_song', 'repeat_all'];
let repeat_mode = REPEAT_OFF;
let muted = false;
let theme_name = 'normal';

const SKIP_SECONDS = 10;
const BIG_FOLDER = 200;            // check before adding more songs than this from a folder
const COUNT_AFTER_SECONDS = 30;    // a song counts as played after this long (or halfway, if shorter)

function set_status(text) {
	$('status').textContent = text;
}

// Run something that talks to the server, and show the message if it goes wrong
async function try_to(action) {
	try {
		return await action();
	} catch (e) {
		console.error(e);
		set_status(e.message);
		return undefined;
	}
}

// ---------------- Turning things into text ----------------

// 222 -> '3:42', 4000 -> '1:06:40'
function short_time(seconds) {
	seconds = Math.max(0, Math.floor(seconds || 0));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor(seconds / 60) % 60;
	const secs = String(seconds % 60).padStart(2, '0');
	return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

// 5520 -> '1h 32m'
function format_total(seconds) {
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor(seconds / 60) % 60;
	return hours ? `${hours}h ${minutes}m` : `${minutes}m ${Math.floor(seconds % 60)}s`;
}

// 1 song, 2 songs
function count_songs(number) {
	return number === 1 ? '1 song' : `${number} songs`;
}

function stars_text(rating) {
	return rating ? '\u2605'.repeat(rating) + '\u2606'.repeat(5 - rating) : '';
}

// '2026-11-26 10:59' -> 'Today 10:59', 'Yesterday 10:59' or '26 Nov 2026'
function short_last_played(text) {
	if (!text) return '';
	const [day, time] = text.split(' ');
	const [year, month, date] = day.split('-').map(Number);
	const now = new Date();
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	// Rounded because a day is 23 or 25 hours long when the clocks change
	const days_ago = Math.round((today - new Date(year, month - 1, date)) / 86400000);
	if (days_ago === 0) return 'Today ' + time;
	if (days_ago === 1) return 'Yesterday ' + time;
	const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	return `${String(date).padStart(2, '0')} ${months[month - 1]} ${year}`;
}

// ---------------- The playlist table ----------------

const COLUMNS = [
	{name: 'num', heading: '#'},
	{name: 'title', heading: 'Title', text: (song) => song.title},
	{name: 'artist', heading: 'Artist', text: (song) => song.artist},
	{name: 'album', heading: 'Album', text: (song) => song.album},
	{name: 'year', heading: 'Year', text: (song) => song.year || ''},
	{name: 'time', heading: 'Time', text: (song) => short_time(song.length)},
	{name: 'rating', heading: 'Rating', text: (song) => stars_text(song.rating)},
	{name: 'plays', heading: 'Plays', text: (song) => song.plays},
	{name: 'last', heading: 'Last played', text: (song) => short_last_played(song.last_played)},
	{name: 'more', heading: ''},
];

// Make the row for one song
function make_row(song) {
	const row = make('tr');
	for (const column of COLUMNS) {
		const cell = make('td', {className: column.name});
		if (column.name === 'more') {
			// The same menu as right-clicking, for phones and tablets
			const button = make('button', {title: 'More', tabIndex: -1}, '\u22ee');
			button.onclick = (event) => {
				event.stopPropagation();
				select(song);
				show_menu(song_menu, event.clientX, event.clientY);
			};
			cell.append(button);
		}
		row.append(cell);
	}
	row.onclick = () => {
		select(song);
		// No double-clicking on a touch screen - a tap plays the song
		if (matchMedia('(hover: none)').matches) play_song(song);
	};
	row.ondblclick = () => play_song(song);
	row.oncontextmenu = (event) => {
		event.preventDefault();
		select(song);
		show_menu(song_menu, event.clientX, event.clientY);
	};
	song.row = row;
	fill_row(song);
}

// Put a song's details in its row
function fill_row(song) {
	COLUMNS.forEach((column, index) => {
		if (column.text) song.row.cells[index].textContent = column.text(song);
	});
}

// Put the rows on screen in the order of 'songs', and update everything that goes with them
function refresh_playlist() {
	songs.forEach((song, index) => {
		if (!song.row) make_row(song);
		song.row.cells[0].textContent = index + 1;
	});
	$('songs').replaceChildren(...songs.map((song) => song.row));
	$('empty').hidden = songs.length > 0;
	let total = 0;
	for (const song of songs) total += song.length;
	$('playlist_summary').textContent = songs.length ? `${count_songs(songs.length)} \u00b7 ${format_total(total)}` : 'No songs';
	remember_state();
}

// Move the red bar to a song (null = no song) and show its details
function select(song) {
	if (selected) selected.row.classList.remove('selected');
	if (song !== selected) resume_at = 0;
	selected = song;
	if (song) {
		song.row.classList.add('selected');
		scroll_to(song.row);
	}
	song_info(song);
}

// Scroll the table just far enough to see a row (allowing for the headings, which cover the top)
function scroll_to(row) {
	const box = $('table_box');
	const top = row.offsetTop - $('headings').offsetHeight;
	const bottom = row.offsetTop + row.offsetHeight;
	if (top < box.scrollTop) box.scrollTop = top;
	else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
}

// The song details at the top of the window
let info_song = null;

function song_info(song) {
	$('current_song').textContent = song ? song.title : '';
	const box = $('song_info');
	box.replaceChildren();
	if (!song) {
		box.textContent = 'No Song Selected';
	} else {
		const times = song.plays === 1 ? 'once' : `${song.plays} times`;
		const played = song.plays ? `${times}, last ${short_last_played(song.last_played)}` : 'never';
		const year = song.year ? song.year + (song.year_is_original ? ' (first release)' : '') : 'Unknown';
		const lines = [
			`Artist: ${song.artist}`,
			`Album: ${song.album}`,
			`Track: ${song.track || 'Unknown'}\u2003Genre: ${song.genre}`,
			`Duration: ${short_time(song.length)}\u2003Year: ${year}`,
			`Played: ${played}`,
			`Rating: ${stars_text(song.rating) || 'not rated'}`,
			`Composer: ${song.composer}`,
			`Publisher: ${song.publisher}`,
		];
		// Phones only have room for the first two lines
		lines.forEach((line, index) => box.append(make('div', {className: index < 2 ? '' : 'extra'}, line)));
	}
	// Only fetch the picture when it's a different song
	if (song !== info_song) {
		info_song = song;
		$('art').src = song ? art_address(song) : 'static/icons/music_note.png';
	}
}

function art_address(song) {
	return 'art?path=' + encodeURIComponent(song.path);
}

// No album art - show the music note
$('art').onerror = () => {
	if (!$('art').src.endsWith('music_note.png')) $('art').src = 'static/icons/music_note.png';
};

// ---------------- Sorting ----------------
// Clicking a heading sorts by that column, clicking it again sorts the other way.

// What to compare for each column, most important first. Artist sorts by album then track within
// each artist, so albums stay in their proper order.
function sort_key(song, column) {
	const title = song.title.toLowerCase();
	const artist = song.artist.toLowerCase();
	const album = song.album.toLowerCase();
	const track = song.track || 0;
	if (column === 'title') return [title, artist];
	if (column === 'artist') return [artist, album, track, title];
	if (column === 'album') return [album, track, title];
	if (column === 'year') return [song.year ? 0 : 1, song.year || 0, artist, album, track, title];
	if (column === 'rating') return [song.rating, song.plays, title];
	if (column === 'plays') return [song.plays, title];
	if (column === 'last') return [song.last_played, title];
	return [song.length, title];
}

function compare_keys(a, b) {
	for (let i = 0; i < a.length; i++) {
		if (a[i] < b[i]) return -1;
		if (a[i] > b[i]) return 1;
	}
	return 0;
}

function sort_playlist(column) {
	if (!songs.length) return;
	// Same column again = flip it. Rating, Plays and Last played start with the biggest at the top.
	let reverse = ['rating', 'plays', 'last'].includes(column);
	if (column === sort_column) reverse = !sort_reverse;
	const keyed = songs.map((song) => ({song: song, key: sort_key(song, column)}));
	keyed.sort((a, b) => reverse ? compare_keys(b.key, a.key) : compare_keys(a.key, b.key));
	songs = keyed.map((item) => item.song);
	mark_changed();
	sort_column = column;
	sort_reverse = reverse;
	show_headings();
	refresh_playlist();
	if (selected) scroll_to(selected.row);
}

function show_headings() {
	$('headings').replaceChildren(...COLUMNS.map((column) => {
		const cell = make('th', {className: column.name, scope: 'col'});
		if (column.name === 'num' || column.name === 'more') {
			cell.append(make('span', {}, column.heading));
			return cell;
		}
		let text = column.heading;
		if (column.name === sort_column) text += sort_reverse ? ' \u25bc' : ' \u25b2';
		const button = make('button', {tabIndex: -1}, text);
		button.onclick = () => sort_playlist(column.name);
		cell.append(button);
		return cell;
	}));
}

// ---------------- Adding and removing songs ----------------

// Ask the server for the details of some songs, 100 at a time so there's something to look at
// while a big folder is read for the first time
async function get_details(paths, doing) {
	const found = [];
	for (let start = 0; start < paths.length; start += 100) {
		if (paths.length > 100) set_status(`${doing}... ${start} of ${paths.length}`);
		const answer = await ask_server('api/songs', {songs: paths.slice(start, start + 100)});
		found.push(...answer.songs);
	}
	return found;
}

async function add_songs() {
	const chosen = await choose_songs(last_folder);
	if (!chosen) return;
	last_folder = chosen.folder;
	await try_to(async () => {
		let paths = chosen.songs;
		let skipped = 0;
		if (chosen.whole) {
			set_status('Looking for songs...');
			const found = (await ask_server('api/folder?folder=' + encodeURIComponent(chosen.folder))).songs;
			// Leave out songs that are already in the playlist
			const already = new Set(songs.map((song) => song.path));
			paths = found.filter((path) => !already.has(path));
			skipped = found.length - paths.length;
			if (!paths.length) {
				set_status(found.length ? 'Everything in that folder is already in the playlist' : 'No songs in that folder');
				return;
			}
			if (paths.length > BIG_FOLDER) {
				const yes = await ask_question('Add a Folder', `Found ${paths.length} songs. Add them all?`, [['Cancel', null], ['Add them all', true]]);
				if (!yes) {
					set_status('');
					return;
				}
			}
		}
		const new_songs = await get_details(paths, 'Adding songs');
		songs.push(...new_songs);
		mark_changed();
		refresh_playlist();
		if (!selected && songs.length) select(songs[0]);
		set_status(`Added ${count_songs(new_songs.length)}` + (skipped ? ` (${skipped} already in the playlist)` : ''));
	});
}

function delete_song() {
	if (!selected) return;
	const index = songs.indexOf(selected);
	if (selected === current) {
		// Deleting the song that's playing - stop it
		stop();
		forget_current();
	}
	songs.splice(index, 1);
	mark_changed();
	const next = current || songs[Math.min(index, songs.length - 1)] || null;
	select(next);
	refresh_playlist();
}

// Nothing is loaded any more
function forget_current() {
	if (current) current.row.classList.remove('playing');
	current = null;
	audio.removeAttribute('src');
	audio.load();
}

// Take everything out of the playlist on screen (saved playlists aren't touched)
function empty_playlist() {
	stop();
	forget_current();
	select(null);
	songs = [];
}

async function delete_all_songs() {
	if (!songs.length) return;
	const yes = await ask_question('Remove Songs', 'Take every song out of this playlist?\n\nThe saved playlist stays as it is until you save.', [['Cancel', null], ['Remove them all', true]]);
	if (!yes) return;
	empty_playlist();
	mark_changed();
	refresh_playlist();
	set_status('');
}

// Move the selected song up (-1) or down (+1)
function move_song(direction) {
	if (!selected) return;
	const index = songs.indexOf(selected);
	const other = index + direction;
	if (other < 0 || other >= songs.length) return;
	[songs[index], songs[other]] = [songs[other], songs[index]];
	mark_changed();
	refresh_playlist();
	scroll_to(selected.row);
}

// ---------------- Playing ----------------

let listened_seconds = 0;     // how long this song has really been listened to
let play_counted = false;
let last_tick = 0;            // when we last added to listened_seconds

// Play a song in the list - everything that plays a song uses this.
// start is how many seconds into it to begin.
function play_song(song, start = 0) {
	if (!song || !songs.includes(song)) return;
	if (current) current.row.classList.remove('playing');
	current = song;
	current.row.classList.add('playing');
	stopped = false;
	resume_at = 0;
	listened_seconds = 0;
	play_counted = false;
	last_tick = 0;
	audio.src = 'song?path=' + encodeURIComponent(song.path);
	if (start) audio.currentTime = start;
	apply_volume();
	start_audio();
	visualiser.clear(song.path);
	select(song);
	set_status('Loading...');
	show_position(start);
	show_on_lock_screen(song);
	remember_state();
}

function start_audio() {
	keep_android_awake(true);
	audio.play().catch((e) => {
		// AbortError only means another song was picked before this one got going.
		// Files that won't play are dealt with in audio.onerror.
		if (e.name === 'NotAllowedError') set_status('Press Play to start the music');
	});
}

// ---------------- Keeping Android awake ----------------
// With the screen off, Android only lets Chrome make a sound while Chrome is running a special
// "playing media" service. In the gap between two songs nothing is playing, so Chrome stops that
// service - and Android won't let it start another one until you're looking at Chrome again.
// The next song then plays with no sound, even though its time carries on going up.
//
// So on Android a second sound, far too quiet to hear, plays the whole time the music is on.
// There's never a gap, so the service never stops. It's paused whenever the music is.
const quiet = $('quiet');
const on_android = /Android/i.test(navigator.userAgent);
if (on_android) {
	quiet.src = 'static/quiet.mp3';
	quiet.preload = 'auto';
}

function keep_android_awake(on) {
	if (!on_android) return;
	if (!on) quiet.pause();
	else if (quiet.paused) quiet.play().catch((e) => console.log('Quiet sound did not start:', e));
}

audio.onpause = () => {
	// This also happens when a song reaches its end, which is exactly when the quiet sound
	// has to carry on. Otherwise it's really been paused - by you, or by a phone call.
	if (audio.paused && !audio.ended) {
		keep_android_awake(false);
		show_state_on_lock_screen();
	}
};

// The phone carries on by itself after a call, without going through start_audio()
audio.onplay = () => keep_android_awake(true);

// The song has started (or carried on). The bars are only fetched now, so that on a slow
// connection they don't hold up the music.
audio.onplaying = () => {
	if (!current || stopped) return;
	if ($('status').textContent === 'Loading...') set_status('');
	show_state_on_lock_screen();
	visualiser.load(current.path);
};

// The music has run out before the next bit has arrived
audio.onwaiting = () => {
	if (!stopped) set_status('Loading...');
};

audio.onerror = () => {
	if (!current || stopped) return;
	const song = current;
	stop();
	const text = `Can't play ${song.title}`;
	set_status(text);
	// Ask the server if it knows why (copy-protected, for example)
	ask_server('api/check?path=' + encodeURIComponent(song.path)).catch((e) => {
		// Unless something else has been started in the meantime
		if (stopped && current === song) set_status(`${text}: ${e.message}`);
	});
};

// How long the song is. The browser knows best once it has loaded it.
function song_length() {
	if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
	return current ? current.length : 0;
}

// The Play button: carry on if this song is paused, otherwise play the selected song
function play() {
	if (!songs.length) {
		set_status('Playlist is empty - add some songs first');
		return;
	}
	if (!stopped && audio.paused && selected === current) {
		start_audio();
		return;
	}
	play_song(selected || songs[0], resume_at);
}

function pause() {
	if (stopped) return;
	if (audio.paused) start_audio();
	else audio.pause();
	remember_state();
}

function play_pause() {
	if (stopped) play();
	else pause();
}

function stop() {
	stopped = true;
	audio.pause();
	keep_android_awake(false);
	if (current) audio.currentTime = 0;
	show_position(0);
	set_status('Stopped');
	remember_state();
}

// Next button and end of song: the next song, or a random one if Shuffle is on
function next_track(song_finished = false) {
	if (!songs.length) return;
	if (song_finished && sleep_at_song_end) {
		sleep_now();
		return;
	}
	// Repeat Song only matters when a song finishes - the Next button still moves on
	if (song_finished && repeat_mode === REPEAT_SONG) {
		play_song(current);
		return;
	}
	const index = songs.indexOf(current || selected);
	if (shuffle && songs.length > 1) {
		// Any song except the one that's just been on
		let other = Math.floor(Math.random() * (songs.length - 1));
		if (index >= 0 && other >= index) other++;
		play_song(songs[other]);
		return;
	}
	if (index + 1 < songs.length) {
		play_song(songs[index + 1]);
	} else if (repeat_mode === REPEAT_ALL) {
		play_song(songs[0]);
	} else if (song_finished) {
		stop();
		set_status('End of playlist');
	}
}

function previous_song() {
	if (!songs.length) return;
	play_song(songs[Math.max(0, songs.indexOf(current || selected) - 1)]);
}

audio.onended = () => next_track(true);

function skip(seconds) {
	if (stopped || !current) return;
	const time = audio.currentTime + seconds;
	if (time >= song_length()) {
		// Skipped past the end - move on as if the song had finished
		next_track(true);
		return;
	}
	audio.currentTime = Math.max(0, time);
	show_position(audio.currentTime);
}

// ---------------- The position slider ----------------

let dragging = false;

function show_position(time) {
	const slider = $('position');
	slider.max = Math.max(1, Math.floor(song_length()));
	if (!dragging) slider.value = time;
	$('time_now').textContent = short_time(dragging ? Number(slider.value) : time);
	$('time_total').textContent = short_time(song_length());
}

// 'input' is while it's being dragged, 'change' is when it's let go
$('position').oninput = () => {
	dragging = true;
	$('time_now').textContent = short_time(Number($('position').value));
};
$('position').onchange = () => {
	dragging = false;
	if (stopped || !current) {
		show_position(0);
		return;
	}
	audio.currentTime = Number($('position').value);
	if (audio.paused) start_audio();
};

// The browser calls this a few times a second while a song is playing, even with the screen off
audio.ontimeupdate = () => {
	if (stopped) return;
	show_position(audio.currentTime);
	listened();
	if (sleep_end) sleep_tick();
};

// Add up how long the song has been listened to - jumping ahead doesn't count -
// and count it as played once that's long enough
function listened() {
	const now = performance.now();
	const gap = (now - last_tick) / 1000;
	const first = last_tick === 0;
	last_tick = now;
	// A long gap means it was paused, not playing
	if (audio.paused || first || gap > 5) return;
	listened_seconds += gap;
	if (play_counted || listened_seconds < Math.min(COUNT_AFTER_SECONDS, song_length() / 2)) return;
	play_counted = true;
	const path = current.path;
	try_to(async () => update_history(path, await ask_server('api/played', {song: path})));
}

// New plays or rating for a song - update every row it's in, and the details at the top
function update_history(path, history) {
	for (const song of songs) {
		if (song.path === path) {
			Object.assign(song, history);
			fill_row(song);
		}
	}
	if (selected && selected.path === path) song_info(selected);
}

function rate_selected(rating) {
	if (!selected) {
		set_status('Select a song to rate first');
		return;
	}
	const song = selected;
	try_to(async () => {
		update_history(song.path, await ask_server('api/rate', {song: song.path, rating: rating}));
		set_status(rating ? `${song.title}: ${rating} ${rating === 1 ? 'star' : 'stars'}` : `Rating taken off ${song.title}`);
	});
}

// ---------------- Lock screen and headphone buttons ----------------
// Shows the song on a phone's lock screen, and makes its buttons (and headphone ones) work

function show_on_lock_screen(song) {
	if (!('mediaSession' in navigator)) return;
	navigator.mediaSession.metadata = new MediaMetadata({
		title: song.title, artist: song.artist, album: song.album,
		artwork: [{src: new URL(art_address(song), location.href).href}],
	});
}

// Tell the phone whether it's playing and how far through it is. Without this it could show the
// time of the quiet sound instead of the song's.
function show_state_on_lock_screen() {
	if (!('mediaSession' in navigator)) return;
	navigator.mediaSession.playbackState = stopped ? 'none' : audio.paused ? 'paused' : 'playing';
	if (!stopped && Number.isFinite(audio.duration) && audio.duration > 0) {
		navigator.mediaSession.setPositionState({
			duration: audio.duration, playbackRate: 1, position: Math.min(audio.currentTime, audio.duration),
		});
	}
}

audio.onseeked = show_state_on_lock_screen;

if ('mediaSession' in navigator) {
	const buttons = {
		play: play, pause: () => audio.pause(), stop: stop,
		previoustrack: previous_song, nexttrack: () => next_track(),
	};
	for (const [name, action] of Object.entries(buttons)) {
		try {
			navigator.mediaSession.setActionHandler(name, action);
		} catch (e) {
			// This browser hasn't got that button
		}
	}
}

// ---------------- Volume ----------------

function apply_volume(fade = 1) {
	audio.muted = muted;
	audio.volume = Number($('volume').value) / 100 * fade;
	$('volume_level').textContent = muted ? 'Muted' : $('volume').value + '%';
	set_picture($('mute'), muted ? 'mute_on' : 'mute_off', muted ? 'Unmute' : 'Mute');
}

// Moving the slider also turns Mute off, so you hear the change
$('volume').oninput = () => {
	muted = false;
	apply_volume();
	remember_state();
};

function change_volume(step) {
	$('volume').value = Number($('volume').value) + step;
	$('volume').oninput();
}

function toggle_mute() {
	muted = !muted;
	apply_volume();
	remember_state();
}

// ---------------- Shuffle and Repeat ----------------

function show_modes() {
	set_picture($('shuffle'), shuffle ? 'shuffle_on' : 'shuffle_off', shuffle ? 'Shuffle: On' : 'Shuffle: Off');
	set_picture($('repeat'), REPEAT_PICTURES[repeat_mode], REPEAT_LABELS[repeat_mode]);
}

function toggle_shuffle() {
	shuffle = !shuffle;
	show_modes();
	remember_state();
}

function toggle_repeat() {
	repeat_mode = (repeat_mode + 1) % 3;
	show_modes();
	remember_state();
}

// ---------------- Sleep timer ----------------

const FADE_SECONDS = 10;
const MOST_SLEEP_MINUTES = 600;
let sleep_end = 0;                // when to stop, as a Date.now() time (0 = not set)
let sleep_at_song_end = false;
let sleep_choice = 'off';         // which menu item is ticked

function cancel_sleep_timer() {
	sleep_end = 0;
	sleep_at_song_end = false;
	sleep_choice = 'off';
	$('sleep_label').textContent = '';
	apply_volume();
}

function set_sleep_minutes(minutes, choice) {
	cancel_sleep_timer();
	sleep_choice = choice;
	sleep_end = Date.now() + minutes * 60000;
	set_status(`The music will stop in ${minutes} minutes`);
	sleep_tick();
}

async function sleep_other() {
	const answer = await ask_text('Sleep Timer', `Stop the music after how many minutes? (1 to ${MOST_SLEEP_MINUTES})`, 'Set',
		{type: 'number', min: 1, max: MOST_SLEEP_MINUTES, step: 1});
	if (answer !== null) set_sleep_minutes(Number(answer), 'other');
}

function sleep_after_song() {
	cancel_sleep_timer();
	sleep_at_song_end = true;
	sleep_choice = 'song';
	$('sleep_label').textContent = 'Sleep: end of song';
	set_status('The music will stop at the end of this song');
}

// Shows the time left, fades the music at the end, then stops it
function sleep_tick() {
	const left = (sleep_end - Date.now()) / 1000;
	if (left <= 0) {
		sleep_now();
		return;
	}
	$('sleep_label').textContent = 'Sleep in ' + short_time(Math.ceil(left));
	if (left <= FADE_SECONDS) apply_volume(left / FADE_SECONDS);
}

function sleep_now() {
	stop();
	cancel_sleep_timer();
	set_status('Sleep timer - music stopped');
}

// Keeps the countdown going when nothing's playing (ontimeupdate does it the rest of the time)
setInterval(() => {
	if (sleep_end) sleep_tick();
}, 500);

function sleep_items() {
	const items = [{label: 'Off', ticked: sleep_choice === 'off', action: () => {
		cancel_sleep_timer();
		set_status('Sleep timer off');
	}}];
	for (const minutes of [15, 30, 45, 60]) {
		items.push({label: `${minutes} minutes`, ticked: sleep_choice === minutes, action: () => set_sleep_minutes(minutes, minutes)});
	}
	items.push({label: 'Other time...', ticked: sleep_choice === 'other', action: sleep_other});
	items.push({label: 'End of this song', ticked: sleep_choice === 'song', action: sleep_after_song});
	return items;
}

// ---------------- Playlists ----------------

// The playlist's name goes above the table and in the browser tab, with a * if it isn't saved
function update_title() {
	const name = (playlist_file || auto_playlist_name || 'New Playlist') + (playlist_changed ? ' *' : '');
	$('playlist_name').textContent = 'Playlist: ' + name;
	document.title = 'Online MP3 - ' + name;
}

function mark_changed() {
	playlist_changed = true;
	resume_at = 0;
	if (sort_column) {
		// It may not be in sorted order any more, so take the arrow off
		sort_column = '';
		show_headings();
	}
	update_title();
}

// Before throwing the playlist away, offer to save it. True means it's OK to carry on.
async function ok_to_discard() {
	if (!playlist_changed || !songs.length) return true;
	const answer = await ask_question('Save Playlist', 'Save changes to the playlist first?',
		[['Cancel', null], ["Don't save", 'no'], ['Save', 'yes']]);
	if (answer === 'yes') return await save_playlist();
	return answer === 'no';
}

// Put a new list of songs on screen
function fill_playlist(new_songs, file, auto_name) {
	empty_playlist();
	songs = new_songs;
	playlist_file = file;
	auto_playlist_name = auto_name;
	playlist_changed = false;
	sort_column = '';
	show_headings();
	update_title();
	refresh_playlist();
	if (songs.length) select(songs[0]);
}

async function load_playlist(name) {
	const list = await ask_server('api/playlist?name=' + encodeURIComponent(name));
	const details = await get_details(list.songs, 'Opening');
	fill_playlist(details, name, '');
	if (list.missing) {
		// They've been left out, so it's different from what's in the file
		playlist_changed = true;
		update_title();
		set_status(`Opened ${name} - ${count_songs(list.missing)} could not be found`);
	} else {
		set_status(`Opened ${name} - ${count_songs(songs.length)}`);
	}
}

async function open_playlist() {
	if (!await ok_to_discard()) return;
	await try_to(async () => {
		const names = (await ask_server('api/playlists')).names;
		const name = await ask_from_list('Open Playlist', names, 'No saved playlists yet');
		if (name) await load_playlist(name);
	});
}

async function open_auto_playlist(kind) {
	if (!await ok_to_discard()) return;
	await try_to(async () => {
		const auto = await ask_server('api/auto?kind=' + kind);
		fill_playlist(await get_details(auto.songs, 'Opening'), '', auto.name + ' (auto)');
		// Show which column it's in order of
		sort_column = auto.column === 'last_played' ? 'last' : auto.column;
		sort_reverse = true;
		show_headings();
		set_status(songs.length ? `${auto.name} - ${count_songs(songs.length)}` : `${auto.name} - no songs yet`);
	});
}

async function new_playlist() {
	if (!await ok_to_discard()) return;
	fill_playlist([], '', '');
	set_status('');
}

// Save under a name. Asks before replacing a different playlist. True if it was saved.
async function save_as(name, replace) {
	const paths = songs.map((song) => song.path);
	const answer = await ask_server('api/playlist/save', {name: name, songs: paths, replace: replace});
	if (!answer.saved) {
		const yes = await ask_question('Save Playlist', `There's already a playlist called ${name}. Replace it?`, [['Cancel', null], ['Replace', true]]);
		return yes ? save_as(name, true) : false;
	}
	playlist_file = name;
	auto_playlist_name = '';
	playlist_changed = false;
	update_title();
	remember_state();
	set_status(`Saved ${name}`);
	return true;
}

async function save_playlist_as() {
	if (!songs.length) {
		set_status('Playlist is empty - nothing to save');
		return false;
	}
	const name = await ask_text('Save Playlist As', 'Name for the playlist:', 'Save', {value: playlist_file, maxLength: 100});
	if (name === null) return false;
	return await try_to(() => save_as(name, name === playlist_file)) || false;
}

async function save_playlist() {
	if (!playlist_file) return save_playlist_as();
	if (!songs.length) {
		set_status('Playlist is empty - nothing to save');
		return false;
	}
	return await try_to(() => save_as(playlist_file, true)) || false;
}

// ---------------- Adding a song to another playlist ----------------
// The song goes on the end of that playlist's file. The playlist on screen stays as it is.

async function add_selected_to(name) {
	const song = selected;
	await try_to(async () => {
		const answer = await ask_server('api/playlist/add', {name: name, songs: [song.path]});
		set_status(answer.added ? `Added ${song.title} to ${name}` : `${song.title} is already in ${name}`);
	});
}

async function add_selected_to_new() {
	const name = await ask_text('New Playlist', `Name for a new playlist with ${selected.title} in it:`, 'Make it', {maxLength: 100});
	if (name !== null) await add_selected_to(name);
}

// The menu of saved playlists, fetched each time it opens so it's always up to date
async function add_to_items() {
	if (!selected) return [{label: 'Select a song first', disabled: true}];
	const answer = await try_to(() => ask_server('api/playlists'));
	const items = (answer ? answer.names : []).map((name) => ({
		label: name === playlist_file ? `${name}  (open now)` : name,
		disabled: name === playlist_file,
		action: () => add_selected_to(name),
	}));
	if (!items.length) items.push({label: '(no saved playlists)', disabled: true});
	return [...items, null, {label: 'New playlist...', action: add_selected_to_new}];
}

// ---------------- Themes ----------------

// Change a button's picture (and what it says when the mouse is over it)
function set_picture(button, name, tip) {
	button.dataset.picture = name;
	if (tip) {
		button.title = tip;
		button.setAttribute('aria-label', tip);
	}
	let img = button.tagName === 'IMG' ? button : button.querySelector('img');
	if (!img) {
		img = make('img', {alt: ''});
		button.append(img);
	}
	const address = `static/${THEMES[theme_name].icon_folder}/btn_${name}.png`;
	if (img.getAttribute('src') !== address) img.src = address;
}

function apply_theme(name) {
	theme_name = name in THEMES ? name : 'normal';
	const theme = THEMES[theme_name];
	const set = (key, value) => document.documentElement.style.setProperty('--' + key, value);
	for (const key of ['panel_bg', 'panel_fg', 'title_bg', 'title_fg', 'title_edge', 'header_bg', 'heading_bg',
		'heading_fg', 'heading_hover', 'selected_bg', 'selected_fg', 'hint_fg', 'bars_bg']) set(key, theme[key]);
	// None in themes.py means "the computer's usual colour", which is this grey
	set('window_bg', theme.window_bg || '#d9d9d9');
	set('window_fg', theme.window_fg || 'black');
	set('button_bg', theme.button_bg || '#d9d9d9');
	set('button_fg', theme.button_fg || 'black');
	set('slider', theme.slider_bg || '#00a000');
	$('title').textContent = theme.title;
	for (const item of document.querySelectorAll('[data-picture]')) set_picture(item, item.dataset.picture);
	visualiser.set_theme(theme);
}

function choose_theme(name) {
	apply_theme(name);
	remember_state();
}

// ---------------- Remembering where you were ----------------
// Kept in the browser, so each device has its own. The list of songs is kept too, even if it
// hasn't been saved as a playlist, because phones close pages without asking.

let ready = false;      // don't save anything until what was saved last time has been put back

function remember_state() {
	if (!ready) return;
	const song = current || selected;
	const state = {
		volume: Number($('volume').value), muted: muted, shuffle: shuffle, repeat: repeat_mode, theme: theme_name,
		last_folder: last_folder,
		playlist_file: playlist_file, auto_playlist_name: auto_playlist_name, playlist_changed: playlist_changed,
		songs: songs.map((song) => song.path),
		song: songs.indexOf(song),
		position: stopped ? resume_at : Math.floor(audio.currentTime),
	};
	try {
		localStorage.setItem('online_mp3', JSON.stringify(state));
	} catch (e) {
		// Private browsing, or no room - it just won't be remembered
	}
}

async function restore_state() {
	let state = {};
	try {
		state = JSON.parse(localStorage.getItem('online_mp3')) || {};
	} catch (e) {
		// Nothing saved, or it can't be read
	}
	if (typeof state.volume === 'number') $('volume').value = state.volume;
	muted = state.muted === true;
	shuffle = state.shuffle === true;
	if ([REPEAT_SONG, REPEAT_ALL].includes(state.repeat)) repeat_mode = state.repeat;
	last_folder = typeof state.last_folder === 'string' ? state.last_folder : '';
	apply_theme(state.theme);
	apply_volume();
	show_modes();
	if (Array.isArray(state.songs) && state.songs.length) {
		try {
			await restore_songs(state);
		} catch (e) {
			// The server's away. Leave what's remembered alone, so it's still there next time.
			set_status(e.message + ' Then reload this page.');
			return;
		}
	}
	ready = true;
}

async function restore_songs(state) {
	let missing = 0;
	if (state.playlist_file && !state.playlist_changed) {
		// Open it from the server again, in case it's been changed on another device
		try {
			await load_playlist(state.playlist_file);
		} catch (e) {
			if (!(await ask_server('api/playlists')).names.includes(state.playlist_file)) {
				// That playlist has gone - keep the songs, as a playlist that isn't saved
				state.playlist_file = '';
				state.playlist_changed = true;
			} else {
				throw e;
			}
		}
	}
	if (!songs.length) {
		const details = await get_details(state.songs, 'Opening');
		missing = state.songs.length - details.length;
		fill_playlist(details, state.playlist_file || '', state.auto_playlist_name || '');
		playlist_changed = state.playlist_changed === true || (missing > 0 && Boolean(playlist_file));
		update_title();
		set_status(missing ? `${count_songs(missing)} could not be found` : '');
	}
	// Go back to the song it was on - if it's still in the same place, or somewhere else in the list
	const path = state.songs[state.song];
	const song = songs[state.song] && songs[state.song].path === path ? songs[state.song] : songs.find((song) => song.path === path);
	if (!song) return;
	select(song);
	if (state.position > 0 && state.position < song.length) {
		resume_at = state.position;
		set_status(`Press Play to carry on from ${short_time(resume_at)}`);
	}
}

setInterval(() => {
	if (!stopped && !audio.paused) remember_state();
}, 5000);
addEventListener('pagehide', remember_state);

// ---------------- Menus ----------------

const SHORTCUTS_TEXT = `Space - Play / Pause
Enter - Play the selected song
Left / Right - Back / Forward 10 seconds
Ctrl+Left / Ctrl+Right - Previous / Next song
Up / Down - Volume up / down
M - Mute / Unmute
1 to 5 - Rate the selected song (0 = no rating)
F - Find songs (Search)
Ctrl+O - Open playlist
Ctrl+S - Save playlist`;

const MENUS = {
	'File': () => [
		{label: 'Sleep Timer', items: sleep_items},
		{label: 'Theme', items: () => Object.entries(THEMES).map(([name, theme]) => (
			{label: theme.menu_name, ticked: name === theme_name, action: () => choose_theme(name)}))},
	],
	'Playlist': () => [
		{label: 'New Playlist', action: new_playlist},
		{label: 'Open Playlist...', key: 'Ctrl+O', action: open_playlist},
		{label: 'Save Playlist', key: 'Ctrl+S', action: save_playlist},
		{label: 'Save Playlist As...', action: save_playlist_as},
		null,
		{label: 'Move Song Up', action: () => move_song(-1)},
		{label: 'Move Song Down', action: () => move_song(1)},
		{label: 'Add Song to Another Playlist', items: add_to_items},
		{label: 'Auto Playlists', items: () => Object.entries(AUTO_PLAYLISTS).map(([kind, auto]) => (
			{label: auto.name, action: () => open_auto_playlist(kind)}))},
	],
	'Search': open_search,
	'Add Songs': add_songs,
	'Remove Songs': () => [
		{label: 'Delete the selected song from playlist', action: delete_song},
		{label: 'Delete all songs from playlist', action: delete_all_songs},
	],
	'Help': () => [
		{label: 'Keyboard Shortcuts', action: () => show_message('Keyboard Shortcuts', SHORTCUTS_TEXT)},
	],
};

// Right-click a song, or its three dots
function song_menu() {
	return [
		{label: 'Play', action: () => play_song(selected)},
		{label: 'Add to playlist', items: add_to_items},
		{label: 'Rate', items: () => [
			...[5, 4, 3, 2, 1].map((stars) => ({label: stars_text(stars), action: () => rate_selected(stars)})),
			null,
			{label: 'No rating', action: () => rate_selected(0)},
		]},
		null,
		{label: 'Move Up', action: () => move_song(-1)},
		{label: 'Move Down', action: () => move_song(1)},
		null,
		{label: 'Delete from this playlist', action: delete_song},
	];
}

for (const [name, items] of Object.entries(MENUS)) {
	const button = make('button', {}, name);
	button.onclick = () => {
		if (items === add_songs || items === open_search) {
			// These go straight to their window
			close_menu();
			items();
			return;
		}
		const was_open = button.classList.contains('open');
		close_menu();
		if (was_open) return;
		const box = button.getBoundingClientRect();
		show_menu(items, box.left, box.bottom);
		button.classList.add('open');
	};
	$('menu_bar').append(button);
}

// ---------------- Buttons and keys ----------------

const BUTTONS = [
	['previous', previous_song, 'Previous song'],
	['back10', () => skip(-SKIP_SECONDS), `Back ${SKIP_SECONDS} seconds`],
	['play', play, 'Play'],
	['pause', pause, 'Pause / Resume'],
	['stop', stop, 'Stop'],
	['forward10', () => skip(SKIP_SECONDS), `Forward ${SKIP_SECONDS} seconds`],
	['next', () => next_track(), 'Next song'],
	['shuffle', toggle_shuffle, null],
	['repeat', toggle_repeat, null],
	['mute', toggle_mute, null],
];
for (const [id, action, tip] of BUTTONS) {
	$(id).onclick = action;
	if (tip) {
		$(id).title = tip;
		$(id).setAttribute('aria-label', tip);
	}
}
$('move_up').onclick = () => move_song(-1);
$('move_down').onclick = () => move_song(1);
$('add_to').onclick = () => {
	const box = $('add_to').getBoundingClientRect();
	show_menu(add_to_items, box.left, box.bottom);
};

const KEYS = {
	' ': play_pause,
	'Enter': play,
	'ArrowLeft': () => skip(-SKIP_SECONDS),
	'ArrowRight': () => skip(SKIP_SECONDS),
	'ArrowUp': () => change_volume(5),
	'ArrowDown': () => change_volume(-5),
	'm': toggle_mute,
	'f': open_search,
};
const CTRL_KEYS = {
	'ArrowLeft': previous_song,
	'ArrowRight': () => next_track(),
	'o': open_playlist,
	's': save_playlist,
};

document.addEventListener('keydown', (event) => {
	// (Esc in a window is dealt with in windows.js)
	if (event.key === 'Escape' && !$('dialog').open) close_menu();
	// Leave the keyboard alone while a window or menu is open
	if ($('dialog').open || open_menu || event.altKey || event.metaKey) return;
	const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
	let action = event.ctrlKey ? CTRL_KEYS[key] : KEYS[key];
	if (!event.ctrlKey && /^[0-5]$/.test(key)) action = () => rate_selected(Number(key));
	if (!action) return;
	// If you've used Tab to get to a button, Space and Enter press that button
	if ((key === ' ' || key === 'Enter') && document.activeElement.matches('button:focus-visible')) return;
	event.preventDefault();
	action();
});

// A button that's been clicked with the mouse shouldn't then be pressed by the space bar
document.addEventListener('click', (event) => {
	const button = event.target.closest('#controls button, #playlist footer button');
	if (button && event.detail > 0) button.blur();
});

// ---------------- Start ----------------

const visualiser = new Visualiser($('bars'), () => (stopped || audio.paused ? null : audio.currentTime));
show_headings();
update_title();
restore_state();
