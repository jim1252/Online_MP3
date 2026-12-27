# Everything to do with the songs and playlists on the server's disk.
#
# Songs are always known by their path INSIDE the music folder, with forward slashes,
# e.g. 'ABBA/Gold/01 Dancing Queen.mp3'. That's what the web page sends and what's saved in
# the database, so moving the whole music folder somewhere else doesn't lose anything -
# just change config.ini.

import configparser
import os
import sqlite3
from datetime import datetime
from functools import lru_cache
from io import BytesIO
from mutagen.asf import ASF
from mutagen.mp3 import MP3
from mutagen.mp4 import MP4
from mutagen.wave import WAVE
from PIL import Image

script_dir = os.path.dirname(os.path.abspath(__file__))

# ---------------- Settings ----------------
config = configparser.ConfigParser(interpolation=None)
config.read(os.path.join(script_dir, 'config.ini'), encoding='utf-8')

music_folder = os.path.abspath(os.path.expanduser(
	config.get('folders', 'music', fallback='').strip() or '~/Music'))
playlist_folder = os.path.abspath(os.path.expanduser(
	config.get('folders', 'playlists', fallback='').strip() or os.path.join(script_dir, 'playlists')))
port = config.getint('web', 'port', fallback=8130)
host = config.get('web', 'host', fallback='0.0.0.0').strip()

database_file = os.path.join(script_dir, 'online_mp3.db')

# Something went wrong that's worth telling the person about. app.py sends the message to the page.
class PlayerError(Exception):
	pass

# ---------------- Paths ----------------

# Turn a path from the web page into a real one on the disk.
# It must stay inside the music folder - this is what stops someone asking for
# '../../etc/passwd' and reading files that are nothing to do with the player.
def full_path(song):
	if not isinstance(song, str) or '\0' in song:
		raise PlayerError('That is not a proper song path')
	path = os.path.normpath(os.path.join(music_folder, song))
	if path != music_folder and not path.startswith(music_folder.rstrip(os.sep) + os.sep):
		raise PlayerError('That is outside the music folder')
	return path

# The other way round: a real path to a path inside the music folder
def short_path(path):
	return os.path.relpath(path, music_folder).replace(os.sep, '/')

# The kinds of music file the player knows, and what reads the tags of each one.
# Kinds that browsers can't play are dealt with in convert.py.
SONG_KINDS = {'.mp3': MP3, '.mp2': MP3, '.wav': WAVE, '.m4a': MP4, '.wma': ASF}

# Which kind a file is, going by its ending: '.mp3', '.wma' and so on
def song_kind(name):
	return os.path.splitext(name)[1].lower()

def is_song(name):
	return song_kind(name) in SONG_KINDS

# True if it's a song in the music folder and the file is there
def song_exists(song):
	try:
		path = full_path(song)
	except PlayerError:
		return False
	return is_song(path) and os.path.isfile(path)

# Like full_path(), but complains if the song isn't there
def song_file(song):
	if not song_exists(song):
		raise PlayerError('That song could not be found')
	return full_path(song)

# If the music is on a USB drive that isn't plugged in, say so plainly. Without this every
# song would look as if it had been deleted.
def check_music_folder():
	if not os.path.isdir(music_folder):
		raise PlayerError(f"The music folder {music_folder} isn't there - check config.ini, or that the drive is plugged in")

# Turn a path into the name shown for it: 'ABBA/Gold/Fernando.mp3' -> 'Fernando'
def display_name(path):
	return os.path.splitext(os.path.basename(path))[0]

# ---------------- The database ----------------
# online_mp3.db has two tables:
#   history - plays, last played and star rating for each song (this is what's worth backing up)
#   tags    - a copy of each song's tags, so files only get read once. Safe to lose.

def connect():
	con = sqlite3.connect(database_file, timeout=15)
	con.row_factory = sqlite3.Row
	return con

def set_up():
	os.makedirs(playlist_folder, exist_ok=True)
	con = connect()
	# WAL lets one device read while another is saving
	con.execute('PRAGMA journal_mode=WAL')
	con.execute('''CREATE TABLE IF NOT EXISTS history (
		path TEXT PRIMARY KEY,
		plays INTEGER NOT NULL DEFAULT 0,
		last_played TEXT NOT NULL DEFAULT '',
		rating INTEGER NOT NULL DEFAULT 0)''')
	con.execute('''CREATE TABLE IF NOT EXISTS tags (
		path TEXT PRIMARY KEY,
		modified REAL, size INTEGER,
		title TEXT, artist TEXT, album TEXT, track INTEGER,
		composer TEXT, publisher TEXT, genre TEXT,
		year INTEGER, year_is_original INTEGER, length REAL)''')
	con.commit()
	con.close()

# ---------------- Tags ----------------

# Each kind of file has its own code names for the same tags. 'original' is the year a song first
# came out, and 'year' is usually the year of that album. '' means that kind hasn't got one.
MP3_CODES = {'title': 'TIT2', 'artist': 'TPE1', 'album': 'TALB', 'track': 'TRCK', 'composer': 'TCOM',
	'publisher': 'TPUB', 'genre': 'TCON', 'original': 'TDOR', 'year': 'TDRC'}
# \xa9 is the copyright sign, which really is part of the names
M4A_CODES = {'title': '\xa9nam', 'artist': '\xa9ART', 'album': '\xa9alb', 'track': 'trkn', 'composer': '\xa9wrt',
	'publisher': '', 'genre': '\xa9gen', 'original': '', 'year': '\xa9day'}
WMA_CODES = {'title': 'Title', 'artist': 'Author', 'album': 'WM/AlbumTitle', 'track': 'WM/TrackNumber',
	'composer': 'WM/Composer', 'publisher': 'WM/Publisher', 'genre': 'WM/Genre',
	'original': 'WM/OriginalReleaseYear', 'year': 'WM/Year'}
# MP2 and WAV files use the same names as MP3
TAG_CODES = {'.mp3': MP3_CODES, '.mp2': MP3_CODES, '.wav': MP3_CODES, '.m4a': M4A_CODES, '.wma': WMA_CODES}

# The text of one tag, or '' if the song hasn't got it
def tag_text(tags, code):
	if not tags or not code or code not in tags:
		return ''
	value = tags[code]
	if code == 'trkn':
		# M4A track numbers come as [(3, 12)], meaning 3 of 12
		return str(value[0][0] or '')
	if isinstance(value, list):
		# M4A and WMA tags come as a list, because a song can have two artists
		value = ' / '.join(str(item) for item in value)
	return str(value).replace('\0', ' / ').strip()

# The year from a date tag like '1979-05-01' (None if there isn't one)
def tag_year(tags, code):
	start = tag_text(tags, code)[:4]
	if start.isascii() and start.isdigit() and int(start) > 0:
		return int(start)
	return None

def read_tags_from_file(song, path):
	details = {
		'title': display_name(song), 'artist': 'Unknown', 'album': 'Unknown', 'track': None,
		'composer': 'Unknown', 'publisher': 'Unknown', 'genre': 'None',
		'year': None, 'year_is_original': 0, 'length': 0,
	}
	try:
		audio = SONG_KINDS[song_kind(path)](path)
	except Exception as e:
		print('Could not read', path, e)
		return details
	details['length'] = audio.info.length
	tags = audio.tags
	codes = TAG_CODES[song_kind(path)]
	for name in ('title', 'artist', 'album', 'composer', 'publisher', 'genre'):
		details[name] = tag_text(tags, codes[name]) or details[name]
	# Track is often '3/12' - we only want the 3
	track = tag_text(tags, codes['track']).split('/')[0].strip()
	if track.isascii() and track.isdigit() and len(track) < 7:
		details['track'] = int(track)
	# MP3s can have number codes for the genre, like (17). .genres turns them into words like Rock.
	if tags and 'TCON' in tags and tags['TCON'].genres:
		details['genre'] = tags['TCON'].genres[0]
	# Year: best is the original release date (when the song first came out). If that's not
	# there, use the recording date or release date, usually the year of that album.
	original = tag_year(tags, codes['original'])
	if original:
		details['year'] = original
		details['year_is_original'] = 1
	else:
		details['year'] = tag_year(tags, codes['year']) or tag_year(tags, 'TDRL')
	return details

# Tags for one song - from the database if we've read it before and the file hasn't changed since
def get_tags(con, song):
	path = song_file(song)
	info = os.stat(path)
	row = con.execute('SELECT * FROM tags WHERE path = ?', (song,)).fetchone()
	if row and row['modified'] == info.st_mtime and row['size'] == info.st_size:
		return dict(row)
	details = read_tags_from_file(song, path)
	details.update(path=song, modified=info.st_mtime, size=info.st_size)
	con.execute('''INSERT OR REPLACE INTO tags
		(path, modified, size, title, artist, album, track, composer, publisher, genre, year, year_is_original, length)
		VALUES (:path, :modified, :size, :title, :artist, :album, :track, :composer, :publisher, :genre,
			:year, :year_is_original, :length)''', details)
	# Save each one straight away, so another device isn't kept waiting while a big folder is read
	con.commit()
	return details

# Everything the page needs to show some songs: tags, plays and rating.
# Songs whose file has gone are left out.
def song_details(songs):
	found = []
	con = connect()
	try:
		for song in songs:
			if not song_exists(song):
				continue
			details = get_tags(con, song)
			details.update(get_history(con, song))
			found.append(details)
	finally:
		con.close()
	return found

# ---------------- Looking through folders ----------------

# What's in one folder: the folders inside it and its songs
def browse(folder):
	check_music_folder()
	path = full_path(folder)
	if not os.path.isdir(path):
		raise PlayerError('That folder could not be found')
	folders = []
	songs = []
	try:
		names = sorted(os.listdir(path), key=str.lower)
	except OSError:
		raise PlayerError("The server isn't allowed to look in that folder")
	for name in names:
		if name.startswith('.'):
			# Hidden files and folders
			continue
		whole = os.path.join(path, name)
		if os.path.isdir(whole):
			folders.append({'name': name, 'path': short_path(whole)})
		elif is_song(name):
			songs.append({'name': display_name(name), 'path': short_path(whole)})
	here = '' if path == music_folder else short_path(path)
	return {'folder': here, 'parent': os.path.dirname(here), 'folders': folders, 'songs': songs}

# Every song in a folder and all the folders inside it, in folder then file name order
# (most albums' file names start with the track number, so they come out in track order)
def songs_in_folder(folder):
	check_music_folder()
	path = full_path(folder)
	found = []
	for here, folders, files in os.walk(path):
		folders[:] = sorted((name for name in folders if not name.startswith('.')), key=str.lower)
		for name in sorted(files, key=str.lower):
			if is_song(name) and not name.startswith('.'):
				found.append(short_path(os.path.join(here, name)))
	return found

# ---------------- Play history and star ratings ----------------

def get_history(con, song):
	row = con.execute('SELECT plays, last_played, rating FROM history WHERE path = ?', (song,)).fetchone()
	if row is None:
		return {'plays': 0, 'last_played': '', 'rating': 0}
	return dict(row)

# Add one play to a song. The adding up is done inside the database, so two devices playing
# the same song at once both get counted.
def count_play(song):
	song_file(song)
	now = datetime.now().strftime('%Y-%m-%d %H:%M')
	con = connect()
	try:
		con.execute('''INSERT INTO history (path, plays, last_played) VALUES (?, 1, ?)
			ON CONFLICT (path) DO UPDATE SET plays = plays + 1, last_played = excluded.last_played''', (song, now))
		con.commit()
		return get_history(con, song)
	finally:
		con.close()

# Give a song 0 to 5 stars (0 = not rated)
def rate(song, rating):
	song_file(song)
	if type(rating) is not int or not 0 <= rating <= 5:
		raise PlayerError('A rating has to be 0 to 5')
	con = connect()
	try:
		con.execute('''INSERT INTO history (path, rating) VALUES (?, ?)
			ON CONFLICT (path) DO UPDATE SET rating = excluded.rating''', (song, rating))
		con.commit()
		return get_history(con, song)
	finally:
		con.close()

# ---------------- Auto playlists ----------------
# Made from the play history each time you open one, so they're always up to date.
AUTO_PLAYLIST_SIZE = 50     # most songs in Recently played and Most played

AUTO_PLAYLISTS = {
	'recent': {'name': 'Recently played', 'column': 'last_played',
		'sql': "WHERE last_played != '' ORDER BY last_played DESC", 'limit': AUTO_PLAYLIST_SIZE},
	'most': {'name': 'Most played', 'column': 'plays',
		'sql': 'WHERE plays > 0 ORDER BY plays DESC, last_played DESC', 'limit': AUTO_PLAYLIST_SIZE},
	'top': {'name': 'Top rated (4 stars and up)', 'column': 'rating',
		'sql': 'WHERE rating >= 4 ORDER BY rating DESC, plays DESC', 'limit': None},
	'favourites': {'name': 'Favourites (5 stars)', 'column': 'rating',
		'sql': 'WHERE rating = 5 ORDER BY plays DESC', 'limit': None},
}

def auto_playlist(kind):
	check_music_folder()
	if kind not in AUTO_PLAYLISTS:
		raise PlayerError('There is no auto playlist called that')
	auto = AUTO_PLAYLISTS[kind]
	con = connect()
	rows = con.execute('SELECT path FROM history ' + auto['sql']).fetchall()
	con.close()
	songs = [row['path'] for row in rows if song_exists(row['path'])]
	return {'name': auto['name'], 'column': auto['column'], 'songs': songs[:auto['limit']]}

# ---------------- Playlists ----------------
# Playlists are .m3u files, the same as the desktop player uses. Each song is written relative
# to the playlist's own folder ('../../Music/ABBA/...'), which VLC and MP3_Player both understand.

# The file for a playlist name. The name is typed by a person, so make sure it's only a name
# and can't point at another folder.
def playlist_path(name):
	if not isinstance(name, str):
		raise PlayerError('Give the playlist a name')
	name = name.strip()
	if not name:
		raise PlayerError('Give the playlist a name')
	if name.startswith('.') or len(name) > 100 or any(c in '/\\:*?"<>|' or ord(c) < 32 for c in name):
		raise PlayerError('Playlist names can\'t start with a dot or have any of these in them:  / \\ : * ? " < > |')
	# A playlist copied in from elsewhere might be .m3u8
	for ending in ('.m3u', '.m3u8'):
		path = os.path.join(playlist_folder, name + ending)
		if os.path.isfile(path):
			return path
	return os.path.join(playlist_folder, name + '.m3u')

def playlist_names():
	names = set()
	for name in os.listdir(playlist_folder):
		if name.lower().endswith(('.m3u', '.m3u8')) and not name.startswith('.'):
			names.add(display_name(name))
	return sorted(names, key=str.lower)

# Work out which of our songs a line in a playlist file means (None if we haven't got it).
# Playlists copied from another computer have that computer's paths in them, e.g.
#   C:\Users\james\Music\ABBA\Gold\Fernando.mp3
# so if the path isn't right for this computer, take folders off the front one at a time
# until what's left is a song in the music folder: ABBA/Gold/Fernando.mp3
def find_song(line):
	path = os.path.normpath(os.path.join(playlist_folder, line))
	if path.startswith(music_folder.rstrip(os.sep) + os.sep) and song_exists(short_path(path)):
		return short_path(path)
	parts = [part for part in line.replace('\\', '/').split('/') if part not in ('', '.', '..')]
	for start in range(len(parts)):
		song = '/'.join(parts[start:])
		if song_exists(song):
			return song
	return None

# Read a playlist file. Returns the songs, and the lines for songs that couldn't be found.
def read_playlist(name):
	check_music_folder()
	path = playlist_path(name)
	if not os.path.isfile(path):
		raise PlayerError(f'There is no playlist called {name}')
	songs = []
	missing = []
	# utf-8-sig copes with files saved by Windows programs that add a marker at the start
	with open(path, 'r', encoding='utf-8-sig', errors='replace') as f:
		for line in f:
			line = line.strip()
			# Skip blank lines and #comment lines like #EXTM3U and #EXTINF
			if not line or line.startswith('#'):
				continue
			song = find_song(line)
			if song:
				songs.append(song)
			else:
				print('Missing from playlist:', line)
				missing.append(line)
	return songs, missing

# The lines that go in a playlist file for these songs
def playlist_lines(songs):
	lines = []
	for details in song_details(songs):
		# #EXTINF holds the length and name so other players can show them without reading the song
		text = f"#EXTINF:{int(details['length'])},{details['artist']} - {details['title']}"
		lines.append(' '.join(text.split()))
		lines.append(os.path.relpath(full_path(details['path']), playlist_folder).replace(os.sep, '/'))
	return lines

# Save a playlist. If there's already one with that name and replace is False, nothing is
# written and it returns False, so the page can ask first.
def save_playlist(name, songs, replace):
	check_music_folder()
	path = playlist_path(name)
	if os.path.exists(path) and not replace:
		return False
	lines = ['#EXTM3U'] + playlist_lines(songs)
	# Write to a spare file then swap it in, so a power cut can't leave half a playlist
	spare = path + '.saving'
	with open(spare, 'w', encoding='utf-8') as f:
		f.write('\n'.join(lines) + '\n')
	os.replace(spare, path)
	return True

# Add songs to the end of a playlist (making it if it doesn't exist).
# Ones already in it are skipped. Returns how many were added.
def add_to_playlist(name, songs):
	check_music_folder()
	path = playlist_path(name)
	already = set()
	start = '#EXTM3U\n'
	if os.path.isfile(path):
		already = set(read_playlist(name)[0])
		with open(path, 'rb') as f:
			data = f.read()
		# Make sure the file ends with a new line before adding to it
		start = '' if data == b'' or data.endswith(b'\n') else '\n'
	new = []
	for song in songs:
		if song_exists(song) and song not in already:
			new.append(song)
			already.add(song)
	if new:
		# 'a' = append: add to the end without touching what's already there
		with open(path, 'a', encoding='utf-8') as f:
			f.write(start + '\n'.join(playlist_lines(new)) + '\n')
	return len(new)

# ---------------- Album art ----------------
# Picture files to look for in a song's folder when the song has no art inside it
COVER_FILES = ['cover.jpg', 'cover.png', 'folder.jpg', 'folder.png', 'front.jpg', 'front.png', 'albumart.jpg']

# What kind of picture some data is, going by how it starts (None = not a picture we know)
def picture_type(data):
	if data.startswith(b'\xff\xd8'):
		return 'image/jpeg'
	if data.startswith(b'\x89PNG'):
		return 'image/png'
	if data.startswith(b'GIF8'):
		return 'image/gif'
	if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
		return 'image/webp'
	return None

# The picture inside a WMA's tag. It starts with a byte for the type of picture, 4 bytes for its size,
# and two pieces of text (each one ends with two zero bytes). The picture is whatever's left, so
# its size tells us where it starts.
def wma_picture(value):
	size = int.from_bytes(value[1:5], 'little')
	return value[-size:] if 0 < size < len(value) else b''

# The pictures stored inside a song, best first
def pictures_inside(path):
	tags = SONG_KINDS[song_kind(path)](path).tags
	if not tags:
		return []
	if song_kind(path) == '.m4a':
		return [bytes(picture) for picture in tags.get('covr', [])]
	if song_kind(path) == '.wma':
		return [wma_picture(picture.value) for picture in tags.get('WM/Picture', [])]
	# Picture type 3 is "front cover" in the ID3 standard, so put those first
	pictures = sorted(tags.getall('APIC'), key=lambda picture: picture.type != 3)
	return [picture.data for picture in pictures]

# A song's album art as (data, type), or None if it hasn't got any
def album_art(song):
	path = song_file(song)
	# 1. Art stored inside the song's tags
	try:
		pictures = pictures_inside(path)
	except Exception as e:
		print('Could not read album art from', path, e)
		pictures = []
	for picture in pictures:
		kind = picture_type(picture)
		if kind:
			return picture, kind
	# 2. A cover picture in the same folder as the song (any upper/lower case)
	folder = os.path.dirname(path)
	files = {name.lower(): name for name in os.listdir(folder)}
	for cover in COVER_FILES:
		if cover in files:
			with open(os.path.join(folder, files[cover]), 'rb') as f:
				data = f.read()
			kind = picture_type(data)
			if kind:
				return data, kind
	return None

# Size the album art is sent at (pixels). Pictures inside songs can be bigger than the song's
# first minute of music, so shrinking them lets the song start sooner.
ART_SIZE = 300

# Album art shrunk to a small JPEG. The last 200 are remembered.
# 'modified' is only there so a changed file is done again.
@lru_cache(maxsize=200)
def small_album_art(song, modified):
	found = album_art(song)
	if found is None:
		return None
	try:
		img = Image.open(BytesIO(found[0])).convert('RGB')
		img.thumbnail((ART_SIZE, ART_SIZE))
		small = BytesIO()
		img.save(small, 'JPEG', quality=80)
	except Exception as e:
		print('Could not shrink the album art for', song, e)
		return None
	return small.getvalue(), 'image/jpeg'
