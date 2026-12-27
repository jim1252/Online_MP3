# Online MP3

The web version of [MP3_Player](https://github.com/jim1252/MP3_Player). It runs on the home server and
opens in the browser on any phone, tablet or computer on the home network. The music plays on
whichever device you open it on. It's completely separate from MP3_Player, which carries on as it was.

- **Shared by every device:** the songs, playlists, play counts and star ratings
- **Separate on each device:** volume, theme, shuffle, repeat, and what was playing

## Setting it up on the server

These commands are run on the server (over SSH, or in a terminal on it).

**1. Get it from GitHub and install**

```bash
sudo apt install git python3-venv ffmpeg
cd ~
git clone https://github.com/jim1252/Online_MP3
cd Online_MP3
python3 -m venv venv
venv/bin/pip install -r requirements.txt
```

(`ffmpeg` is for the visualiser bars, and for playing WMA and other music that browsers can't.)

**2. Tell it where the music is**

```bash
cp config.example.ini config.ini
nano config.ini
```

Set `music =` to the folder with the music in. Check the port (8130) is free with
`sudo ss -tlnp | grep 8130` - no answer means it's free.

**3. Try it**

```bash
venv/bin/python app.py
```

Open `http://homeserver:8130` on another device. If the name isn't found, use the server's IP
address (`hostname -I` shows it). Press Ctrl+C to stop it.

If the page won't open and the server's firewall is on (`sudo ufw status`), let the home network in.
Change 192.168.1 to match the start of your own IP addresses:

```bash
sudo ufw allow from 192.168.1.0/24 to any port 8130 proto tcp
```

**4. Start it automatically**

```bash
sudo cp online-mp3.service /etc/systemd/system/
sudo systemctl enable --now online-mp3
systemctl status online-mp3      # should say "active (running)"
```

**5. Nicer address (optional)**

If Apache is serving your other pages, this puts the player at `/mp3/` alongside them:

```bash
sudo a2enmod proxy proxy_http
sudo cp mp3-apache.conf /etc/apache2/conf-available/mp3.conf
sudo a2enconf mp3
sudo apachectl configtest        # should say "Syntax OK"
sudo systemctl reload apache2
```

There's no password, so anyone on the home network can use it. Don't open its port to the internet.

## Kinds of music it plays

| Kind | What happens |
|---|---|
| MP3, WAV, M4A (AAC) | Played as they are |
| WMA, MP2, M4A (Apple Lossless) | The server makes an MP3 copy the first time, which takes a few seconds, and plays that |

The original files are never changed. The copies go in the `converted` folder. It's safe to delete, and never
grows past 5 GB: the ones played longest ago make way for new ones. (`MOST_SPACE` in `convert.py` changes that.)

Copy-protected WMA files can't be played, and the player says so if you try one.

## Finding songs

**Search** (or the F key) looks through the whole collection. Fill in as many boxes as you like: a song has
to match all of them.

- Capitals, accents and punctuation don't matter, and part of a word is enough: `acdc` finds AC/DC.
- **Anything** looks at everything about a song, including its folder and file name.
- **Year** can be `1985`, `1980s`, `1980-1989`, `1980-` (since) or `-1980` (up to).
- With every box empty it lists all the music.

The first time the player starts, it reads the details of every song in the background. That can take a
while with a big collection; Search shows how far it's got, and finds the songs it's read so far.
After that it only reads new and changed songs. It looks for those when the player starts, and when
somebody searches if it hasn't looked in the last 10 minutes.

## Bringing playlists over from MP3_Player

Copy the `.m3u` files into the `playlists` folder here. They have the other computer's paths in them
(like `C:\Users\james\Music\ABBA\Gold\Fernando.mp3`), but the player works out which song is meant,
as long as the folders inside the music folder are the same (`ABBA/Gold/Fernando.mp3`).

Play counts and star ratings start afresh.

## Updating

```bash
cd ~/Online_MP3
git pull
venv/bin/pip install -r requirements.txt
sudo systemctl restart online-mp3
```

`config.ini`, `online_mp3.db`, `playlists/` and `converted/` aren't in git, so updates don't touch them.

## Worth backing up

- `online_mp3.db` - play counts and star ratings
- `playlists/`
- `config.ini`

## If something's wrong

`journalctl -u online-mp3 -n 50` shows the last 50 lines from the player.

If songs are slow to start, it's usually the network rather than the player. On the server, this
shows how fast it can send a song without the network being involved (put a real song's path in):

```bash
curl -G -o /dev/null -w '%{speed_download} bytes a second\n' --data-urlencode 'path=ABBA/Gold/Fernando.mp3' http://localhost:8130/song
```

If that's in the millions, the player is fine and it's the connection between the two that's slow.
