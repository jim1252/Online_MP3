# Works out the bouncing bars for a song - the same sums as visualiser.py in MP3_Player.
#
# The server decodes the song with ffmpeg and works out how loud each band of frequencies is,
# 30 times a second. The web page downloads the answer and draws the bars in step with the song.
# Doing it here means phones have less to do, and the sound itself is played the ordinary way,
# so nothing about the bars can interrupt the music.
#
# Needs ffmpeg:  sudo apt install ffmpeg   (without it the music still plays, with no bars)

import subprocess
import threading
from functools import lru_cache
import numpy as np

# If you change FPS, BANDS or SEGMENTS, change them at the top of static/visualiser.js too
FPS = 30               # how many times a second the bars are worked out
BANDS = 20             # number of bars
SEGMENTS = 12          # number of lights in each bar
LOWEST_HZ = 50         # frequency of the left-hand bar
HIGHEST_HZ = 14000     # frequency of the right-hand bar
RANGE_DB = 45          # loudness range shown, from an empty bar to a full one
FFT_SIZE = 2048        # number of samples looked at for each frame
STEP = 1024            # samples from one frame to the next
RATE = STEP * FPS      # samples a second to ask ffmpeg for (30720), so frames line up exactly
CHUNK = 300            # frames worked out in one go

# Only work out one song at a time, so several devices can't bog the server down
one_at_a_time = threading.Lock()

# Which FFT bins belong to which band - bands are spaced like a piano keyboard
# (each one a fixed step higher than the last), so bass doesn't get squashed into one bar
def make_band_map():
	freqs = np.fft.rfftfreq(FFT_SIZE, 1 / RATE)
	edges = np.geomspace(LOWEST_HZ, HIGHEST_HZ, BANDS + 1)
	band_map = np.zeros((len(freqs), BANDS), dtype=np.float32)
	for b in range(BANDS):
		in_band = (freqs >= edges[b]) & (freqs < edges[b + 1])
		if not in_band.any():
			# Band narrower than one bin (very low notes) - use the nearest bin
			in_band[np.argmin(abs(freqs - (edges[b] + edges[b + 1]) / 2))] = True
		band_map[in_band, b] = 1 / in_band.sum()
	return band_map

BAND_MAP = make_band_map()
WINDOW = np.hanning(FFT_SIZE).astype(np.float32)

# Loudness of every band for a block of samples: one row per frame, one column per band
def loudness(samples, frames):
	starts = np.arange(frames) * STEP
	chunk = samples[starts[:, None] + np.arange(FFT_SIZE)] * WINDOW
	power = np.abs(np.fft.rfft(chunk, axis=1)) ** 2
	return (10 * np.log10(power @ BAND_MAP + 1e-12)).astype(np.float32)

# The level of every band for every frame, as bytes: 0 is an empty bar, 255 a full one.
# The last 30 songs are remembered. 'modified' is only there so a changed file is done again.
@lru_cache(maxsize=30)
def analyse(path, modified):
	command = ['ffmpeg', '-v', 'error', '-nostdin', '-i', 'file:' + path, '-map', '0:a:0',
		'-ac', '1', '-ar', str(RATE), '-f', 's16le', '-']
	rows = []
	with one_at_a_time:
		with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as ffmpeg:
			# Start with half a block of silence so the first frame is centred on the start of the song
			samples = np.zeros(FFT_SIZE // 2, dtype=np.float32)
			# Read a bit at a time, so even a two-hour mix doesn't use much memory
			while True:
				data = ffmpeg.stdout.read(CHUNK * STEP * 2)
				if not data:
					break
				new = np.frombuffer(data[:len(data) // 2 * 2], dtype='<i2').astype(np.float32) / 32768
				samples = np.concatenate((samples, new))
				frames = (len(samples) - FFT_SIZE) // STEP + 1
				if frames > 0:
					rows.append(loudness(samples, frames))
					samples = samples[frames * STEP:]
	if not rows:
		raise ValueError('ffmpeg could not read the song')
	db = np.concatenate(rows)
	# Scale each band to the song, so treble bars move as much as bass bars.
	# A band can't be boosted more than 25dB though, or quiet hiss would fill the bar.
	loudest = np.percentile(db, 99, axis=0)
	loudest = np.maximum(loudest, loudest.max() - 25)
	levels = np.clip((db - (loudest - RANGE_DB)) / RANGE_DB, 0, 1)
	# Round to whole lights. It looks the same, and squashes down much smaller for sending.
	return (np.round(levels * SEGMENTS) * (255 // SEGMENTS)).astype(np.uint8).tobytes()
