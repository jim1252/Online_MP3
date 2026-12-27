# Online MP3 - the player's web server.
# Run:  python app.py   then open http://homeserver:8130 on any device on the home network.
#
# This file only answers requests from the web page. The work is done in:
#   library.py            - songs, tags, playlists, play counts and ratings
#   convert.py            - makes an MP3 copy of songs that browsers can't play, such as WMA
#   search.py             - finding songs by artist, album, track, genre and year
#   visualiser.py         - works out the bouncing bars
#   static/player.js      - the player itself, which runs in the browser

import gzip
import os
from flask import Flask, Response, abort, jsonify, render_template, request
from werkzeug.wsgi import wrap_file
import convert
import library
import search
import visualiser
from themes import THEMES

app = Flask(__name__)
# Biggest request the page can send (a playlist of about 50,000 songs)
app.config['MAX_CONTENT_LENGTH'] = 8 * 1024 * 1024

# ---------------- Checks and errors ----------------

# Things that change something must come from our own page. Browsers don't let other websites
# send JSON here without permission, so insisting on JSON keeps them out.
@app.before_request
def only_our_page():
	if request.method == 'POST' and not request.is_json:
		abort(415)

# A problem worth telling the person about - the page shows the message at the bottom
@app.errorhandler(library.PlayerError)
def player_error(e):
	return jsonify(error=str(e)), 400

# Disk full, not allowed to write to a folder and so on
@app.errorhandler(OSError)
def disk_error(e):
	print('Disk problem:', e)
	return jsonify(error=f'The server had a problem with a file: {e.strerror}'), 500

# Tell the browser to always check for a newer version of our own files, so an update from
# GitHub shows up straight away
@app.after_request
def headers(response):
	response.headers['X-Content-Type-Options'] = 'nosniff'
	if 'Cache-Control' not in response.headers or request.path.startswith('/static/'):
		response.headers['Cache-Control'] = 'no-cache'
	return response

# One value out of what the page sent. Lists of songs must be lists.
def sent(key):
	data = request.get_json()
	return data.get(key) if isinstance(data, dict) else None

def sent_songs():
	songs = sent('songs')
	if not isinstance(songs, list):
		raise library.PlayerError('No songs were sent')
	return songs

# ---------------- The page ----------------

@app.get('/')
def page():
	return render_template('index.html', themes=THEMES, auto_playlists=library.AUTO_PLAYLISTS)

# ---------------- Songs ----------------

# What to tell the browser each kind of file is
SOUND_TYPES = {'.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4'}

# The music itself. The browser can ask for part of a song (a "range"), which is how jumping
# about with the slider works.
# The file is handed to waitress to send by itself in the background (wrap_file), so devices on
# a slow connection don't use up the threads and keep everyone else waiting.
@app.get('/song')
def song():
	# This is the song itself, or an MP3 copy if it's a kind that browsers can't play
	path = convert.playable_file(library.song_file(request.args.get('path', '')))
	file = open(path, 'rb')
	info = os.fstat(file.fileno())
	size = info.st_size
	# A label for this version of the file, so the browser can tell if it has changed
	version = f'"{info.st_mtime_ns:x}-{size:x}"'
	start, end, status = 0, size, 200
	# If-Range means "only send part if it's still the same file"
	if request.range and request.headers.get('If-Range', version) == version:
		part = request.range.range_for_length(size)
		if part is None:
			file.close()
			return Response(status=416, headers={'Content-Range': f'bytes */{size}'})
		start, end = part
		status = 206
	file.seek(start)
	response = Response(wrap_file(request.environ, file), status=status, mimetype=SOUND_TYPES[library.song_kind(path)], direct_passthrough=True)
	response.content_length = end - start
	response.headers['Accept-Ranges'] = 'bytes'
	response.headers['ETag'] = version
	if status == 206:
		response.headers['Content-Range'] = f'bytes {start}-{end - 1}/{size}'
	return response

# Why won't a song play? The page asks this after it's had trouble with one. If there's a reason,
# it goes back as an error, like any other problem.
@app.get('/api/check')
def check():
	convert.playable_file(library.song_file(request.args.get('path', '')))
	return jsonify(ok=True)

@app.get('/art')
def art():
	path = library.song_file(request.args.get('path', ''))
	found = library.small_album_art(request.args.get('path', ''), os.path.getmtime(path))
	if found is None:
		abort(404)
	data, kind = found
	return Response(data, mimetype=kind, headers={'Cache-Control': 'private, max-age=3600'})

# The bars for the visualiser
@app.get('/levels')
def levels():
	path = library.song_file(request.args.get('path', ''))
	try:
		data = visualiser.analyse(path, os.path.getmtime(path))
	except (OSError, ValueError) as e:
		print('No bars for', path, e)
		abort(404)
	# Squashed for sending - the browser unsquashes it by itself
	return Response(gzip.compress(data), mimetype='application/octet-stream', headers={'Content-Encoding': 'gzip'})

# Tags, plays and ratings for a list of songs
@app.post('/api/songs')
def songs():
	return jsonify(songs=library.song_details(sent_songs()))

@app.get('/api/browse')
def browse():
	return jsonify(library.browse(request.args.get('folder', '')))

@app.get('/api/folder')
def folder():
	return jsonify(songs=library.songs_in_folder(request.args.get('folder', '')))

# Find songs. The address has whatever's typed in the search boxes, e.g. api/search?artist=abba&year=1970s
@app.get('/api/search')
def find():
	start = max(0, request.args.get('start', 0, type=int))
	return jsonify(search.search(request.args, start))

@app.get('/api/genres')
def genres():
	return jsonify(genres=search.genres())

@app.post('/api/played')
def played():
	return jsonify(library.count_play(sent('song')))

@app.post('/api/rate')
def rate():
	return jsonify(library.rate(sent('song'), sent('rating')))

# ---------------- Playlists ----------------

@app.get('/api/playlists')
def playlists():
	return jsonify(names=library.playlist_names())

@app.get('/api/playlist')
def playlist():
	songs, missing = library.read_playlist(request.args.get('name', ''))
	return jsonify(songs=songs, missing=len(missing))

@app.get('/api/auto')
def auto():
	return jsonify(library.auto_playlist(request.args.get('kind', '')))

@app.post('/api/playlist/save')
def save():
	return jsonify(saved=library.save_playlist(sent('name'), sent_songs(), sent('replace') is True))

@app.post('/api/playlist/add')
def add():
	return jsonify(added=library.add_to_playlist(sent('name'), sent_songs()))

# ---------------- Start ----------------

library.set_up()

if __name__ == '__main__':
	from waitress import serve
	print(f'Music folder:    {library.music_folder}')
	print(f'Playlist folder: {library.playlist_folder}')
	if not os.path.isdir(library.music_folder):
		print("WARNING: the music folder isn't there - check config.ini")
	print(f'Running on port {library.port} - open http://homeserver:{library.port}')
	# Get the songs ready for searching, in the background
	search.start_reading()
	# threads = how many requests can be answered at the same moment
	serve(app, host=library.host, port=library.port, threads=12)
