// Music visualiser - bouncing bars that follow the song that's playing.
// visualiser.py on the server works out the levels; this draws them. It's the same design as
// visualiser.py in MP3_Player, so the settings below have the same names.

const FPS = 30;              // must match visualiser.py
const BANDS = 20;            // must match visualiser.py
const SEGMENTS = 12;         // number of lights in each bar (must match visualiser.py)
const FALL_SPEED = 0.06;     // how quickly bars drop (bigger = faster)
const PEAK_HOLD = 12;        // frames the little peak light waits before it starts to fall
const LATENCY = 0.05;        // seconds - if the bars look slightly early, make this bigger
const SPECKS = 45;           // how many specks of snow, embers or sparkles there are

// direction: 1 = falls down, -1 = floats up.  twinkle: specks keep changing colour
const PARTICLES = {
	snow: {colours: ['white'], direction: 1, speed: 1.0, twinkle: false},
	embers: {colours: ['#ff8c1a', '#ffb000', '#ff4500', '#ff2020'], direction: -1, speed: 0.8, twinkle: true},
	sparkles: {colours: ['#ff2bd6', '#00f0ff', '#fff200', 'white'], direction: -1, speed: 0.5, twinkle: true},
};

function pick(list) {
	return list[Math.floor(Math.random() * list.length)];
}

class Visualiser {
	// canvas: the <canvas> to draw on
	// get_time: function giving how far through the song we are in seconds (null when not playing)
	constructor(canvas, get_time) {
		this.canvas = canvas;
		this.get_time = get_time;
		this.levels = null;       // the levels for the song, 20 numbers for every frame
		this.song = null;         // the song being shown
		this.message = '';
		this.theme = null;
		this.shown = new Array(BANDS).fill(0);
		this.peaks = new Array(BANDS).fill(0);
		this.peak_wait = new Array(BANDS).fill(0);
		this.specks = [];
		for (let i = 0; i < SPECKS; i++) {
			const size = pick([3, 3, 4, 4, 5]);
			// x and y go from 0 to 1 across the canvas, so they still fit if it changes size.
			// Bigger specks are nearer, so they move a little faster.
			this.specks.push({x: Math.random(), y: Math.random(), size: size, colour: 'white',
				speed: 0.3 + size * 0.2 + Math.random() * 0.3});
		}
		setInterval(() => this.tick(), 1000 / FPS);
	}

	set_theme(theme) {
		this.theme = theme;
		this.kind = PARTICLES[theme.particles] || null;
		if (this.kind) {
			for (const speck of this.specks) speck.colour = pick(this.kind.colours);
		}
	}

	// A different song is on its way - forget the old one's levels
	clear(next_song) {
		if (next_song === this.song) return;
		this.song = null;
		this.levels = null;
		this.message = '';
	}

	// Get the levels for a new song
	async load(song) {
		if (song === this.song) return;     // same song again - we've already got them
		this.song = song;
		this.levels = null;
		this.message = 'Tuning in...';
		try {
			const reply = await fetch('levels?path=' + encodeURIComponent(song));
			if (!reply.ok) throw new Error('no levels');
			const levels = new Uint8Array(await reply.arrayBuffer());
			if (this.song !== song) return;     // another song has started since we asked
			this.levels = levels;
			this.message = '';
		} catch (e) {
			if (this.song === song) this.message = "Can't show bars for this song";
		}
	}

	// Runs 30 times a second: work out how high each bar is, then draw them
	tick() {
		if (document.hidden || !this.theme) return;      // nobody can see it
		const time = this.get_time();
		let start = -1;
		if (time !== null && this.levels) {
			start = Math.floor((time - LATENCY) * FPS) * BANDS;
			if (start + BANDS > this.levels.length) start = -1;
		}
		for (let b = 0; b < BANDS; b++) {
			const target = start >= 0 ? this.levels[start + b] / 255 : 0;
			// Jump straight up to a louder level, but fall slowly - that's what makes it bounce
			this.shown[b] = Math.max(target, this.shown[b] - FALL_SPEED);
			const height = Math.round(this.shown[b] * SEGMENTS);
			// The peak light sits on the highest point for a moment, then drops a light at a time
			if (height >= this.peaks[b]) {
				this.peaks[b] = height;
				this.peak_wait[b] = PEAK_HOLD;
			} else if (this.peak_wait[b] > 0) {
				this.peak_wait[b]--;
			} else if (this.peaks[b] > 0) {
				this.peaks[b]--;
			}
		}
		this.draw();
	}

	draw() {
		const canvas = this.canvas;
		// Match the canvas to its size on screen (sharp on phones, which pack pixels in tighter)
		const sharp = window.devicePixelRatio || 1;
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		if (!width || !height) return;
		if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(height * sharp)) {
			canvas.width = Math.round(width * sharp);
			canvas.height = Math.round(height * sharp);
		}
		const pen = canvas.getContext('2d');
		pen.setTransform(sharp, 0, 0, sharp, 0, 0);
		pen.fillStyle = this.theme.bars_bg;
		pen.fillRect(0, 0, width, height);

		const gap = height < 100 ? 1.5 : 3;
		const bar_w = (width - gap * (BANDS + 1)) / BANDS;
		const seg_h = (height - gap * (SEGMENTS + 1)) / SEGMENTS;
		for (let b = 0; b < BANDS; b++) {
			const lit = Math.round(this.shown[b] * SEGMENTS);
			for (let s = 0; s < SEGMENTS; s++) {
				// s = 0 is the bottom light. Bottom 60% get the first colour, up to 85% the second
				const tier = s < SEGMENTS * 0.6 ? 0 : s < SEGMENTS * 0.85 ? 1 : 2;
				if (s < lit) pen.fillStyle = this.theme.bars_lit[tier];
				else if (s === this.peaks[b] - 1 && this.peaks[b] > lit) pen.fillStyle = this.theme.bars_peak;
				else pen.fillStyle = this.theme.bars_dim[tier];
				pen.fillRect(gap + b * (bar_w + gap), height - (s + 1) * (seg_h + gap), bar_w, seg_h);
			}
		}

		if (this.kind) this.draw_specks(pen, width, height);

		if (this.message) {
			pen.font = '16px Helvetica, Arial, sans-serif';
			pen.textAlign = 'center';
			pen.textBaseline = 'middle';
			pen.fillStyle = '#b3b3b3';
			pen.fillText(this.message, width / 2, height / 2);
		}
	}

	// Move every speck a little, drifting from side to side. Ones that go off the bottom or
	// top start again at the other end.
	draw_specks(pen, width, height) {
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		for (const speck of this.specks) {
			if (!still) {
				speck.y += speck.speed * this.kind.speed * this.kind.direction / height;
				speck.x += (Math.random() - 0.5) / width;
				if (speck.y > 1 || speck.y < -speck.size / height) {
					speck.y = this.kind.direction === 1 ? -speck.size / height : 1;
					speck.x = Math.random();
				}
				if (this.kind.twinkle && Math.random() < 0.05) speck.colour = pick(this.kind.colours);
			}
			pen.fillStyle = speck.colour;
			pen.beginPath();
			pen.arc(speck.x * width, speck.y * height + speck.size / 2, speck.size / 2, 0, Math.PI * 2);
			pen.fill();
		}
	}
}
