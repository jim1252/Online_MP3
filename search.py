# Searching the whole music collection by artist, album, track, genre and year.
#
# Opening every song to read its tags takes far too long to do for each search, so it works like
# the index in a book:
#   1. read_library() goes through the music folder in the background and copies every song's tags
#      into the database (the 'tags' table). The first time can take a while with a big collection.
#      After that only new and changed songs are read, so it's quick.
#   2. The tags are kept in memory as a list called 'catalogue', and that's what gets searched.

import os
import re
import threading
import time
import unicodedata
import library

# Look for new and changed songs again if it's been this long since the last look (seconds).
# It's only checked when somebody searches.
LOOK_AGAIN_AFTER = 10 * 60
# Most songs sent to the page in one go. "Show more" asks for the next lot.
PAGE_SIZE = 200

# Every song we know about, sorted by artist, album and track. Never changed once it's made -
# a new list takes its place - so searches can carry on while the music is being read.
catalogue = []

reading = threading.Lock()      # held while read_library() is running, so only one runs at once
progress = {'done': 0, 'total': 0}
last_look = None                # when read_library() last finished (None = not yet)

# ---------------- Making searches forgiving ----------------

# Make text plain so small differences don't matter: no capitals, accents or punctuation.
# 'Beyoncé' -> 'beyonce',  'AC/DC' -> 'acdc',  "Don't Stop" -> 'dont stop'
def plain(text):
	# NFKD splits an accented letter into the letter and its accent; the accent is then dropped below
	text = unicodedata.normalize('NFKD', text).casefold()
	return ''.join(c for c in text if c.isalnum() or c == ' ')

# The words typed in a search box, made plain
def plain_words(text):
	return plain(' '.join(text.split())).split()

# Work out the first and last year meant by what was typed. Any of these will do:
#   1985    1980s    80s    1980-1989    1980-89    1980- (since)    -1980 (up to)
# Part of a year counts as every year starting with it (198 = 1980 to 1989), so the list
# is already useful while the year is being typed.
def year_range(text):
	text = text.replace(' ', '').replace('\u2013', '-').lower()
	if re.fullmatch(r"'?\d0s", text):
		# 80s = the 1980s, but 10s = the 2010s
		start = int(text.strip("'s"))
		start += 1900 if start >= 30 else 2000
		return start, start + 9
	if re.fullmatch(r'\d\d\d0s', text):
		return int(text[:4]), int(text[:4]) + 9
	match = re.fullmatch(r'(\d{0,4})(-?)(\d{0,4})', text)
	if not match or text == '-':
		raise library.PlayerError('Type the year like 1985, 1980s or 1980-1989')
	first, dash, last = match.groups()
	# Fill in missing digits: 198 -> 1980 for the start, 1989 for the end
	start = int(first.ljust(4, '0')) if first else 1
	if not dash:
		return start, int(first.ljust(4, '9'))
	if not last:
		return start, 9999
	end = int(last.ljust(4, '9'))
	if first and len(last) == 2 and int(first[:2].ljust(2, '0') + last) >= start:
		# 1980-89
		end = int(first[:2].ljust(2, '0') + last)
	return start, end

# ---------------- Reading the music ----------------

# Get the catalogue ready from what's in the database
def load_catalogue():
	global catalogue
	con = library.connect()
	rows = con.execute('SELECT path, title, artist, album, track, genre, year, length FROM tags').fetchall()
	con.close()
	songs = []
	for row in rows:
		song = dict(row)
		# Plain copies of the text, worked out once here so that searching is quick
		song['plain'] = {
			'title': plain(song['title']),
			'artist': plain(song['artist']),
			'album': plain(song['album']),
			'genre': plain(song['genre']),
		}
		# The 'anything' box looks at all of it, and at the folder and file names too, which finds
		# songs with no tags. The | stops a word matching across the end of one and start of the next.
		song['plain']['anything'] = '|'.join([*song['plain'].values(),
			str(song['year'] or ''), plain(song['path'].replace('/', ' '))])
		songs.append(song)
	# Songs with no artist go at the end
	songs.sort(key=lambda song: (song['artist'] == 'Unknown', song['plain']['artist'], song['plain']['album'],
		song['track'] or 0, song['plain']['title']))
	catalogue = songs

# Go through the music folder and bring the database up to date with it
def read_library():
	global last_look
	if not reading.acquire(blocking=False):
		# Already being done
		return
	try:
		progress.update(done=0, total=0)
		# What was found last time can be searched straight away
		load_catalogue()
		songs = library.songs_in_folder('')
		progress['total'] = len(songs)
		con = library.connect()
		# Don't wait for the disk after every song. It's only a copy of the tags, so nothing
		# is lost if there's a power cut.
		con.execute('PRAGMA synchronous=NORMAL')
		try:
			known = {row['path'] for row in con.execute('SELECT path FROM tags')}
			loaded = time.monotonic()
			for song in songs:
				try:
					# Only opens the file if it's new or has changed
					library.get_tags(con, song)
				except (library.PlayerError, OSError, UnicodeError) as e:
					# Deleted since we looked, not allowed to read it, or a very odd file name
					print('Left out of search:', ascii(song), e)
				progress['done'] += 1
				# Let people search what's been read so far
				if time.monotonic() - loaded > 10:
					load_catalogue()
					loaded = time.monotonic()
			# Forget songs that have gone. If there's no music at all it's more likely that a drive
			# isn't plugged in, so leave everything alone.
			if songs:
				gone = known - set(songs)
				con.executemany('DELETE FROM tags WHERE path = ?', [(song,) for song in gone])
				con.commit()
		finally:
			con.close()
		load_catalogue()
	except Exception as e:
		# The player still works without search, so say what happened and carry on
		print('Could not read the music for searching:', e)
	finally:
		last_look = time.monotonic()
		reading.release()

# Start read_library() in the background, unless it's running or was done a short while ago
def start_reading():
	if reading.locked():
		return
	if last_look is None or time.monotonic() - last_look > LOOK_AGAIN_AFTER:
		# daemon means it won't hold things up when the player is stopped
		threading.Thread(target=read_library, daemon=True).start()

# ---------------- Searching ----------------

# Find songs. 'boxes' is what's typed in each search box: anything, artist, album, title, genre, year.
# A song has to match every box that's been filled in, and every word in it, in any order.
# With nothing filled in you get every song. 'start' is how many to skip (for "Show more").
def search(boxes, start=0):
	library.check_music_folder()
	start_reading()
	words = {}
	for box in ('anything', 'artist', 'album', 'title', 'genre'):
		words[box] = plain_words(boxes.get(box, ''))
	years = year_range(boxes['year']) if boxes.get('year', '').strip() else None

	def matches(song):
		if years and not (song['year'] and years[0] <= song['year'] <= years[1]):
			return False
		return all(word in song['plain'][box] for box in words for word in words[box])

	found = [song for song in catalogue if matches(song)]
	page = []
	for song in found[start:start + PAGE_SIZE]:
		# Everything except the plain copies
		page.append({key: value for key, value in song.items() if key != 'plain'})
	return {
		'songs': page,
		'total': len(found),
		# How far it's got, if the music is still being read
		'reading': dict(progress) if reading.locked() else None,
	}

# Every genre in the collection, for the list under the Genre box
def genres():
	return sorted({song['genre'] for song in catalogue if song['genre'] != 'None'}, key=str.lower)
