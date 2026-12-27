# Makes an MP3 copy of songs that web browsers can't play, such as WMA. The original file is never
# touched - the copy goes in the 'converted' folder, next to this file, and is used again next time.
#
# MP3, WAV and ordinary M4A files play in a browser as they are, so they don't come through here.
#
# Needs ffmpeg:  sudo apt install ffmpeg

import hashlib
import os
import subprocess
import threading
import time
from functools import lru_cache
from mutagen.mp4 import MP4
from library import PlayerError, script_dir

converted_folder = os.path.join(script_dir, 'converted')
# Most disk space the copies can use. The ones played longest ago are deleted to make room.
MOST_SPACE = 5 * 1024 ** 3      # 5 GB

# Only convert one song at a time. The browser can ask for the same song twice at once, and this
# makes the second one wait for the first to finish instead of doing it all again.
one_at_a_time = threading.Lock()

# These mark a copy-protected WMA file. They're the ID numbers of the parts of the file that hold
# the protection (Content Encryption, and two later kinds of it), as they appear in the file.
PROTECTED_MARKS = [
	bytes.fromhex('fbb3112223bdd211b4b700a0c955fc6e'),
	bytes.fromhex('14e68a292226174cb935dae07ee9289c'),
	bytes.fromhex('338505438169e6499b74ad12cb86d58c'),
]

# Does this song have to be converted before a browser can play it?
# 'modified' is only there so a changed file is looked at again.
@lru_cache(maxsize=1000)
def needs_converting(path, modified):
	ending = os.path.splitext(path)[1].lower()
	if ending == '.m4a':
		# M4A files can have two kinds of sound inside: AAC, which browsers play, or
		# Apple Lossless, which most don't. AAC's code name starts with mp4a.40
		try:
			return not MP4(path).info.codec.startswith('mp4a.40')
		except Exception as e:
			print('Could not tell what kind of M4A this is:', ascii(path), e)
			return True
	return ending in ('.wma', '.mp2')

# The start of a WMA file says if it's copy-protected
def is_protected(path):
	if not path.lower().endswith('.wma'):
		return False
	with open(path, 'rb') as f:
		# The header comes first, and bytes 16 to 24 say how long it is (1 MB is plenty to look at)
		start = f.read(24)
		length = int.from_bytes(start[16:24], 'little')
		header = f.read(min(length, 1024 * 1024))
	return any(mark in header for mark in PROTECTED_MARKS)

# The file to send to the browser for a song: the song itself, or an MP3 copy of it
def playable_file(path):
	info = os.stat(path)
	if not needs_converting(path, info.st_mtime):
		return path
	if is_protected(path):
		raise PlayerError('This song is copy-protected, so only the program it was bought with can play it')
	# The copy's name is worked out from the song's path, date and size, so if the song changes
	# it gets a new copy
	label = f'{path}|{info.st_mtime_ns}|{info.st_size}'
	copy = os.path.join(converted_folder, hashlib.sha256(os.fsencode(label)).hexdigest() + '.mp3')
	with one_at_a_time:
		if not os.path.isfile(copy):
			make_copy(path, copy)
			make_room(copy)
		# Note when it was last played (for make_room), leaving the date it was made alone
		os.utime(copy, ns=(time.time_ns(), os.stat(copy).st_mtime_ns))
	return copy

def make_copy(path, copy):
	os.makedirs(converted_folder, exist_ok=True)
	# Write to a spare file then swap it in, so a half-finished copy never gets played.
	# -q:a 2 is high quality (around 190 kbps)
	spare = copy + '.part'
	command = ['ffmpeg', '-v', 'error', '-nostdin', '-y', '-i', 'file:' + path, '-map', '0:a:0',
		'-c:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3', 'file:' + spare]
	try:
		result = subprocess.run(command, stderr=subprocess.PIPE)
	except FileNotFoundError:
		raise PlayerError('The server needs ffmpeg to play this kind of song:  sudo apt install ffmpeg')
	if result.returncode != 0 or os.path.getsize(spare) == 0:
		print('Could not convert', ascii(path), result.stderr.decode(errors='replace')[-500:])
		if os.path.exists(spare):
			os.remove(spare)
		raise PlayerError("This song couldn't be converted - the file may be damaged")
	os.replace(spare, copy)

# Delete the copies played longest ago until the rest fit in MOST_SPACE. 'keep' is never deleted.
def make_room(keep):
	copies = []
	for entry in os.scandir(converted_folder):
		if entry.is_file():
			copies.append((entry.stat().st_atime, entry.stat().st_size, entry.path))
	space = sum(size for played, size, path in copies)
	for played, size, path in sorted(copies):
		if space <= MOST_SPACE:
			break
		if path != keep:
			os.remove(path)
			space -= size
