// Talking to the server, menus and pop-up windows - the bits player.js uses to ask you things.

// Find something on the page by its id
function $(id) {
	return document.getElementById(id);
}

// Make a new piece of the page: make('button', {className: 'big'}, 'Text')
// Text always goes in as plain text, so a song called "<b>" can't mess up the page.
function make(kind, settings = {}, text = null) {
	const item = Object.assign(document.createElement(kind), settings);
	if (text !== null) item.textContent = text;
	return item;
}

// ---------------- Talking to the server ----------------

// Ask the server for something. With 'send', that gets sent too (and may change things).
// If it goes wrong this throws an Error with a message fit to show.
async function ask_server(address, send = null) {
	const options = send === null ? {} : {
		method: 'POST',
		headers: {'Content-Type': 'application/json'},
		body: JSON.stringify(send),
	};
	let reply;
	try {
		reply = await fetch(address, options);
	} catch (e) {
		throw new Error("Can't reach the server - is it switched on?");
	}
	let answer = null;
	try {
		answer = await reply.json();
	} catch (e) {
		// Not JSON - dealt with below
	}
	if (!reply.ok || answer === null) {
		throw new Error((answer && answer.error) || `The server had a problem (${reply.status})`);
	}
	return answer;
}

// ---------------- Menus ----------------
// A menu is a list of items:
//   {label, action}         something to click    (also: key, ticked, disabled)
//   {label, items}          opens another menu    (items can be a function, run when it opens)
//   null                    a line between items

let open_menu = null;

function close_menu() {
	if (open_menu) open_menu.remove();
	open_menu = null;
	for (const button of document.querySelectorAll('#menu_bar .open')) button.classList.remove('open');
}

async function show_menu(items, x, y) {
	close_menu();
	const menu = make('div', {className: 'menu'});
	menu.setAttribute('role', 'menu');
	open_menu = menu;
	if (typeof items === 'function') {
		items = await items();
		// Something else was opened, or it was closed, while we were waiting
		if (open_menu !== menu) return;
	}
	for (const item of items) {
		if (item === null) {
			menu.append(make('hr'));
			continue;
		}
		const tick = item.ticked === undefined ? '' : item.ticked ? '\u2713 ' : '\u2003';
		const button = make('button', {disabled: Boolean(item.disabled)}, tick + item.label);
		button.setAttribute('role', 'menuitem');
		if (item.key) button.append(make('span', {className: 'key'}, item.key));
		if (item.items) button.append(make('span', {className: 'key'}, '\u25b8'));
		button.onclick = (event) => {
			event.stopPropagation();
			if (item.items) {
				// Sub-menus take the place of the menu they came from - easier with a thumb
				show_menu(item.items, x, y);
			} else {
				close_menu();
				item.action();
			}
		};
		menu.append(button);
	}
	// A pop-up window covers everything else on the page, so a menu opened from one goes inside it
	($('dialog').open ? $('dialog') : document.body).append(menu);
	// Keep it on the screen
	menu.style.left = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4)) + 'px';
	menu.style.top = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4)) + 'px';
}

// Clicking anywhere else, or resizing, closes the menu
document.addEventListener('pointerdown', (event) => {
	if (open_menu && !open_menu.contains(event.target) && !event.target.closest('#menu_bar')) close_menu();
});
addEventListener('resize', close_menu);

// ---------------- Pop-up windows ----------------

let finish_window = null;

// Show a pop-up window and wait for an answer.
//   title:   text at the top
//   parts:   what goes in the middle
//   answers: [[text, value], ...] buttons along the bottom. value can be a function that works
//            out the answer; if that gives undefined, the window stays open.
// Gives back the value of the button pressed, or null for Cancel / Esc.
function show_window(title, parts, answers) {
	const dialog = $('dialog');
	close_menu();
	if (dialog.open) close_window(null);
	const row = make('div', {className: 'answers'});
	for (const [text, value] of answers) {
		const button = make('button', {className: 'text_button'}, text);
		button.onclick = () => {
			const answer = typeof value === 'function' ? value() : value;
			if (answer !== undefined) close_window(answer);
		};
		row.append(button);
	}
	dialog.setAttribute('aria-label', title);
	dialog.replaceChildren(make('h3', {}, title), ...parts, row);
	return new Promise((resolve) => {
		finish_window = resolve;
		dialog.showModal();
	});
}

function close_window(answer) {
	const finish = finish_window;
	finish_window = null;
	close_menu();
	$('dialog').close();
	if (finish) finish(answer);
}

// Esc (or Back on a phone) counts as Cancel
$('dialog').addEventListener('cancel', (event) => {
	event.preventDefault();
	// If there's a menu open in the window, only close that
	if (open_menu) close_menu();
	else close_window(null);
});

// A message with an OK button
function show_message(title, text) {
	return show_window(title, [make('div', {className: 'body'}, text)], [['OK', null]]);
}

// A question. Gives back the value of the answer that was picked (null for Cancel).
function ask_question(title, text, answers) {
	return show_window(title, [make('div', {className: 'body'}, text)], answers);
}

// Ask for something to be typed in. settings are for the <input>, e.g. {type: 'number', min: 1}
async function ask_text(title, text, button, settings) {
	const body = make('div', {className: 'body'}, text);
	const input = make('input', Object.assign({type: 'text'}, settings));
	input.setAttribute('aria-label', text);
	body.append(input);
	const typed = () => {
		if (!input.value.trim() || !input.reportValidity()) return undefined;
		return input.value.trim();
	};
	input.onkeydown = (event) => {
		if (event.key === 'Enter' && typed() !== undefined) {
			event.preventDefault();
			close_window(typed());
		}
	};
	const answer = show_window(title, [body], [['Cancel', null], [button, typed]]);
	input.focus();
	input.select();
	return answer;
}

// Pick one name from a list
function ask_from_list(title, names, when_empty) {
	const list = make('div', {className: 'body list'});
	for (const name of names) {
		const button = make('button', {}, name);
		button.onclick = () => close_window(name);
		list.append(button);
	}
	if (!names.length) list.append(make('p', {}, when_empty));
	return show_window(title, [list], [['Cancel', null]]);
}

// ---------------- The Add Songs window ----------------
// Shows the folders and songs on the server. Gives back one of:
//   {songs: [...], folder}   the ticked songs
//   {whole: true, folder}    everything in the folder being shown, and the folders inside it
//   null                     cancelled
function choose_songs(start_folder) {
	const where = make('div', {className: 'where'});
	const list = make('div', {className: 'body list'});
	let here = start_folder;

	async function show_folder(folder) {
		let found;
		try {
			found = await ask_server('api/browse?folder=' + encodeURIComponent(folder));
		} catch (e) {
			// The folder it was left in last time may have gone - start again at the top
			if (folder !== '') return show_folder('');
			list.replaceChildren(make('p', {}, e.message));
			return;
		}
		here = found.folder;
		where.textContent = 'Music' + (here ? ' / ' + here.split('/').join(' / ') : '');
		list.replaceChildren();
		list.scrollTop = 0;
		if (here) {
			const up = make('button', {}, '\u2b06 Up a folder');
			up.onclick = () => show_folder(found.parent);
			list.append(up);
		}
		for (const folder of found.folders) {
			const button = make('button', {}, '\ud83d\udcc1 ' + folder.name);
			button.onclick = () => show_folder(folder.path);
			list.append(button);
		}
		if (found.songs.length > 1) {
			const label = make('label');
			const all = make('input', {type: 'checkbox'});
			all.onchange = () => {
				for (const box of list.querySelectorAll('.song')) box.checked = all.checked;
			};
			label.append(all, make('b', {}, 'Tick them all'));
			list.append(label);
		}
		for (const song of found.songs) {
			const label = make('label');
			label.append(make('input', {type: 'checkbox', className: 'song', value: song.path}), make('span', {}, song.name));
			list.append(label);
		}
		if (!found.folders.length && !found.songs.length) list.append(make('p', {}, 'No MP3 songs in this folder'));
	}

	function ticked() {
		const songs = [...list.querySelectorAll('.song:checked')].map((box) => box.value);
		if (!songs.length) {
			where.textContent = 'Tick some songs first, or use Add this whole folder';
			return undefined;
		}
		return {songs: songs, folder: here};
	}

	const answer = show_window('Add Songs', [where, list], [
		['Cancel', null],
		['Add this whole folder', () => ({whole: true, folder: here})],
		['Add ticked songs', ticked],
	]);
	show_folder(start_folder);
	return answer;
}
