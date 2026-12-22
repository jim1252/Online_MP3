# Themes - the colours and pictures that make up the player's look.
#
# Each theme is a list of settings. The web page gets these from app.py when you pick one from
# File > Theme, and make_icons.py reads the 'icon_...' ones to draw each theme's buttons.
#
# To add a new theme:
#   1. Copy the CHRISTMAS block below, give it a new name and change the colours.
#   2. Add it to THEMES at the bottom (the name in quotes is what each device remembers).
#   3. Run  python make_icons.py  to draw its buttons.
#
# Colours can be names ('black', 'white') or #rrggbb codes ('#00e000' is the green).
# None means "the computer's normal colour" (the usual light grey window).

NORMAL = {
	'menu_name': 'Normal',
	'title': "MAC's MEGA MIXES",

	# The window behind everything (None = the usual grey)
	'window_bg': None,
	'window_fg': None,

	# The black panels: now playing strip, playlist, title banner
	'panel_bg': 'black',
	'panel_fg': '#00e000',
	'title_bg': 'black',
	'title_fg': '#00e000',
	'title_edge': '#00e000',

	# Playlist name bar and column headings
	'header_bg': '#101010',
	'heading_bg': '#1c1c1c',
	'heading_fg': '#d0d0d0',
	'heading_hover': '#333333',
	# The selected (playing) song
	'selected_bg': 'red',
	'selected_fg': 'black',
	# 'Click a column heading to sort'
	'hint_fg': '#909090',

	# Move Up / Move Down / Add to Playlist buttons (None = the usual grey buttons)
	'button_bg': None,
	'button_fg': None,

	# The two sliders (None = the usual look)
	'slider_bg': None,
	'slider_trough': None,

	# Visualiser bars, bottom to top: lit colours, then the same lights switched off
	'bars_lit': ('#00e000', '#f0e000', '#ff2020'),
	'bars_dim': ('#003000', '#303000', '#300808'),
	'bars_peak': 'white',
	'bars_bg': 'black',
	# Little specks moving over the bars: None, 'snow', 'embers' or 'sparkles'
	# (what each one looks like is set in PARTICLES in static/visualiser.js)
	'particles': None,

	# Control buttons - the folder their pictures are in, and the colours make_icons.py draws them in
	'icon_folder': 'icons',
	'icon_face': '#111111',     # inside of each round button
	'icon_on': '#00e000',       # the symbol and edge
	'icon_off': '#707070',      # Shuffle/Repeat/Mute when switched off
	'icon_edge': None,          # colour of the ring round each button (None = same as the symbol)
	# Something extra drawn on each button: None, 'snow' (a cap of snow on top),
	# 'slime' (green slime dripping down) or 'neon' (a second glowing ring inside)
	'icon_topper': None,
}

CHRISTMAS = {
	'menu_name': 'Christmas',
	'title': "\u2605  MAC's MERRY MIXES  \u2605",     # \u2605 is a star

	# Deep red window with dark pine-green panels and gold writing
	'window_bg': '#8b0f16',
	'window_fg': 'white',

	'panel_bg': '#0b2e17',
	'panel_fg': '#ffd54a',
	'title_bg': '#0b2e17',
	'title_fg': 'white',
	'title_edge': '#ffd54a',

	'header_bg': '#124022',
	'heading_bg': '#18542d',
	'heading_fg': 'white',
	'heading_hover': '#226b3a',
	'selected_bg': '#d4202a',
	'selected_fg': 'white',
	'hint_fg': '#9fc4a8',

	'button_bg': '#0b2e17',
	'button_fg': '#ffd54a',

	'slider_bg': '#ffd54a',
	'slider_trough': '#0b2e17',

	# Like a string of Christmas lights: green, gold, red, with a white twinkle on top
	'bars_lit': ('#22cc44', '#ffd54a', '#ff2a2a'),
	'bars_dim': ('#0a3316', '#3a3210', '#3a0c0c'),
	'bars_peak': 'white',
	'bars_bg': '#0b2e17',
	'particles': 'snow',

	'icon_folder': 'icons/christmas',
	'icon_face': '#0b2e17',
	'icon_on': '#ffd54a',
	'icon_off': '#7c9c84',
	'icon_edge': None,
	'icon_topper': 'snow',
}

HALLOWEEN = {
	'menu_name': 'Halloween',
	'title': "\u2620  MAC's MONSTER MIXES  \u2620",     # \u2620 is a skull and crossbones

	# Dark purple window, black panels, pumpkin-orange writing and slime-green edges
	'window_bg': '#2a0b3a',
	'window_fg': '#ff8c1a',

	'panel_bg': '#0a0a0a',
	'panel_fg': '#ff8c1a',
	'title_bg': '#0a0a0a',
	'title_fg': '#ff8c1a',
	'title_edge': '#7cff00',

	'header_bg': '#1a0d22',
	'heading_bg': '#24102f',
	'heading_fg': '#c9a0ff',
	'heading_hover': '#3a1a4a',
	'selected_bg': '#ff7518',
	'selected_fg': 'black',
	'hint_fg': '#9a7fb0',

	'button_bg': '#0a0a0a',
	'button_fg': '#ff8c1a',

	'slider_bg': '#ff8c1a',
	'slider_trough': '#0a0a0a',

	# Slime green, pumpkin orange and a spooky purple at the top
	'bars_lit': ('#7cff00', '#ff8c1a', '#b040ff'),
	'bars_dim': ('#1a3300', '#3a2008', '#2a1040'),
	'bars_peak': '#ff2020',
	'bars_bg': '#0a0a0a',
	'particles': 'embers',      # glowing embers floating up, like a bonfire

	'icon_folder': 'icons/halloween',
	'icon_face': '#0a0a0a',
	'icon_on': '#ff8c1a',
	'icon_off': '#6a5a70',
	'icon_edge': None,
	'icon_topper': 'slime',
}

EIGHTIES = {
	'menu_name': "80's",
	'title': "\u2605  MAC's TOTALLY RAD MIXES  \u2605",

	# Neon on a midnight-purple background, like an arcade at night
	'window_bg': '#1a0033',
	'window_fg': '#00f0ff',

	'panel_bg': '#0a0014',
	'panel_fg': '#00f0ff',
	'title_bg': '#0a0014',
	'title_fg': '#ff2bd6',
	'title_edge': '#00f0ff',

	'header_bg': '#1e0040',
	'heading_bg': '#2a0055',
	'heading_fg': '#ff2bd6',
	'heading_hover': '#3d0078',
	'selected_bg': '#ff2bd6',
	'selected_fg': 'black',
	'hint_fg': '#9a7fd0',

	'button_bg': '#2a0055',
	'button_fg': '#00f0ff',

	'slider_bg': '#ff2bd6',
	'slider_trough': '#0a0014',

	# Cyan, hot pink and electric yellow
	'bars_lit': ('#00f0ff', '#ff2bd6', '#fff200'),
	'bars_dim': ('#00303a', '#3a0a32', '#3a3800'),
	'bars_peak': 'white',
	'bars_bg': '#0a0014',
	'particles': 'sparkles',    # neon sparkles drifting up

	'icon_folder': 'icons/eighties',
	'icon_face': '#0a0014',
	'icon_on': '#00f0ff',
	'icon_off': '#5a4a7a',
	'icon_edge': '#ff2bd6',     # pink ring round a cyan symbol
	'icon_topper': 'neon',
}

# Every theme, in the order they appear in the File > Theme menu.
# The name on the left is what each device remembers.
THEMES = {
	'normal': NORMAL,
	'christmas': CHRISTMAS,
	'halloween': HALLOWEEN,
	'eighties': EIGHTIES,
}
