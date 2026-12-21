<div align="center">

<img src="desktop/build/icon.png" width="96" alt="Musikava logo" />

# Musikava

**Your music, uninterrupted.**

A personal music player for YouTube Music's catalog: any song or music video, as audio or video, with no ads and no subscription.
Apps for **Android** (with Android TV and Android Auto), **Windows**, **Linux**, **macOS** and **iPhone**, and a **Docker** server that keeps one library for all of them.

![MIT license](https://img.shields.io/badge/license-MIT-e11d2a?style=flat-square&labelColor=121318)
![Android](https://img.shields.io/badge/Android-TV%20%7C%20Auto-e11d2a?style=flat-square&labelColor=121318)
![Windows, Linux and macOS](https://img.shields.io/badge/desktop-Windows%20%7C%20Linux%20%7C%20macOS-e11d2a?style=flat-square&labelColor=121318)
![Docker](https://img.shields.io/badge/docker-amd64%20%7C%20arm64-e11d2a?style=flat-square&labelColor=121318)

**[Download](https://github.com/yourboiava/musikava/releases/latest)** · [Docker](#docker) · [Configuration](#configuration)

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/M0Y222IE94)

</div>

> Musikava is a fork of [Musike](https://github.com/Ernani1234/musike) by Ernani Neto (MIT, see [LICENSE](LICENSE)). It adds one library shared by every device through your own server, accounts, listening statistics, remote control between devices, offline downloads and Android Auto. Releases come from the `local` branch; `community` is where changes are tried first.

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [User guide](#user-guide): [Home](#home) · [Search](#search) · [Library](#library) · [Playing](#playing) · [Profile](#profile) · [Offline](#offline) · [Devices and rooms](#devices-and-rooms) · [Settings](#settings) · [Phone, car and TV](#phone-car-and-tv)
- [How it works](#how-it-works)
- [Install](#install): [Android](#android) · [Windows](#windows) · [Linux](#linux) · [macOS](#macos) · [iPhone](#iphone) · [Docker](#docker)
- [Guides](#guides): [Accounts](#accounts) · [HTTPS](#https) · [Radio playlist](#radio-playlist) · [Genres](#genres) · [Downloads](#downloads) · [Music files on the server](#music-files-on-the-server) · [Spotify import](#spotify-import) · [Backup and moving](#backup-and-moving) · [Android Auto](#android-auto) · [CarPlay](#carplay)
- [Configuration](#configuration)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [Legal notice](#legal-notice)

## Screenshots

<p align="center">
  <img src="docs/screenshots/home-desktop.jpg" width="100%" alt="Home in the Windows app" /><br/>
  <sub><b>Home.</b> Shortcuts, Replay, Weekly and Daily Mixes, and the queue beside the player.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/artist-desktop.jpg" width="100%" alt="An artist page" /><br/>
  <sub><b>Artist page.</b> Most played songs with play counts, your own plays, and the See all shelves.</sub>
</p>

<p align="center">
  <img src="docs/screenshots/video-desktop.jpg" width="100%" alt="Video mode in full screen" /><br/>
  <sub><b>Video mode.</b> The official music video, full screen, with quality and the player controls.</sub>
</p>

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/home-phone.jpg" width="100%" alt="Home on a phone" /><br/>
      <sub><b>Home on a phone.</b> Favorites, recently played, Rewind and Replay in one screen.</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/now-playing-phone.jpg" width="100%" alt="Now playing on a phone, controlling the Windows app" /><br/>
      <sub><b>Now playing.</b> Full screen on a phone, playing on another device (here the Windows app).</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/search-phone.jpg" width="100%" alt="Search All with the top result" /><br/>
      <sub><b>Search All.</b> Songs, artists, albums and playlists at once, the best match first.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/lyrics-phone.jpg" width="100%" alt="Timed lyrics" /><br/>
      <sub><b>Timed lyrics.</b> The line being sung is highlighted as the song plays.</sub>
    </td>
    <td align="center" colspan="2" width="66%">
      <img src="docs/screenshots/rewind.gif" width="360" alt="Rewind, animated: your year in cards" /><br/>
      <sub><b>Rewind.</b> Your year as a story of cards, from December to January, ready to share.</sub>
    </td>
  </tr>
</table>

## Features

### Listening

- **Search everything at once.** **All** looks for songs, videos, artists, albums and playlists together and puts first what your words most likely mean; tabs narrow it down. Paste a YouTube link to play it, or use **Search a list** to find many songs in one go ("song A, song B, ...").
- **Gapless playback.** Each track plays to its very end and the next one, loaded ten seconds ahead, starts right after it: no silence, no overlap, also with the screen locked.
- **A queue that does what you mean.** What you add plays before the rest of the album or radio, **Play next** before everything. Drag to reorder, swipe a row on the phone, pick many tracks at once and send them to the queue, a playlist, favorites, downloads or the server.
- **Radio from anything.** Any track starts a radio, and when the queue runs out an endless radio carries on from what you were playing. Every radio is also a [playlist you can trim and save](#radio-playlist).
- **Timed lyrics** from [LRCLIB](https://lrclib.net), following the song, with a full screen view.
- **Sleep timer** (minutes, or at the end of the track) and **the same volume for every track**.
- **Podcasts and live radio:** YouTube's podcasts with their episodes, and 24/7 live streams played like a web radio.
- **Content country:** charts, Home and search ranking for the country you pick, each account its own (Settings > General).

### Video

- **Audio or the official music video,** switched at any time from the same point. Musikava only takes the artist's own upload or the label's official one, so a song with no real video keeps playing as audio.
- **Quality up to 4K** (the server's limit, `MUSIKAVA_VIDEO_MAX_HEIGHT`), changed without a gap.
- **Cinema mode, full screen and a floating mini player;** on a computer the video pops out into a window of its own, above every app, and the small floating one is resized by its left edge; on Android it goes on in a small window when you leave the app.

### Artists, albums and discovery

- **Artist pages like YouTube Music's, and more.** Most played songs with their play counts, your own plays of them, albums and singles, videos, live performances, playlists and similar artists. **See all** on videos and live performances opens a list that keeps loading as you scroll. Artists YouTube Music shows without a live or a "fans might also like" shelf get one anyway.
- **The real release year.** YouTube Music dates a remaster by the reissue; Musikava asks MusicBrainz and shows the year the album first came out.
- **Home** greets you by name with shortcuts, the **Weekly Mix** (the same on every device), up to five **Daily Mixes** (one for each genre you play most, half your tracks and half new ones), YouTube Music's picks and charts. Its layout is yours to change.
- **[Genres](#genres)** from MusicBrainz and ListenBrainz: a page and a radio for any genre, a radio that moves from one genre to another, and **Steer** in the queue ("over to jazz", "more rock").

### Your library and your listening

- **Favorites, playlists, followed artists, saved albums and YouTube playlists,** the same on every device when connected to a server.
- **Profile and Replay:** your most played tracks, artists and genres for today, this week, this month, this year or any period, shared as a picture.
- **Rewind:** your year as a story of cards, from December 1 to the end of January, saved or shared as a vertical video.
- **[Import from Spotify](#spotify-import)** through Exportify, and [a backup to a file](#backup-and-moving) of the library and every play.

### Devices and offline

- **One library on your own server,** live on every device, with an account per person. The **Devices** button shows what plays where: move the music to another device or use this one as its remote. The lock screen and the notification follow the device that plays.
- **Rooms:** open your queue to the people around you. Guests find the room, ask to join and add songs; the music plays only on the host's device (a party, a car, a speaker).
- **[Downloads for offline listening](#downloads)** on Android, iPhone, Windows, Linux and macOS, in folders any player can read, plus your own audio files with their tags, editable.
- **[Music files on the server](#music-files-on-the-server),** shared by every account: upload your own files from any device or save YouTube tracks there, and mix them with YouTube tracks in any playlist. A server without internet still plays them.
- **Update the app:** the server keeps the latest build of every app for its devices, and the apps tell you when a new version is out.
- **This computer as a server (preview):** the desktop app can serve its library to the phones and computers of the home network, over HTTPS, with accounts, like a Docker server.
- **Through a proxy:** the server and the apps use the system's proxy (`HTTPS_PROXY` and the like, Windows' settings, the desktop's on Linux).

### Everywhere you listen

- **Android:** [Android Auto](#android-auto) with covers, your favorites, playlists and queue, starting by itself in the car; **Android TV** with a remote-friendly interface; **Share > Musikava** from the YouTube app; swipes between tabs and on the song playing.
- **iPhone:** the same app, with [CarPlay](#carplay) for whoever has Apple's permission.
- **Windows, Linux, macOS:** the whole server inside the app, so it works with or without one. The Windows app is about 4 MB (Tauri over Windows' own WebView2); on Linux and macOS the same light app is a preview next to the Electron one.

### Look

- **Light and dark themes,** a rainbow or any accent colour (presets, a full colour picker, colours saved to your account).
- The rainbow is optimized, but on some devices, especially with a 120-144 Hz screen, it still costs battery and CPU. Choose a static colour instead, for example the green (Settings > Look); the rainbow only moves for a moment after you touch or scroll.
- **Seven languages:** English, Italian, German, French, Spanish, Brazilian Portuguese, Vietnamese.

## User guide

A short tour of the app, the same on every device; what only phones, cars and TVs have is [at the end](#phone-car-and-tv). The tabs are Home, Search, Library, Podcasts, Live and Profile (on a phone, the bar at the bottom; on a computer, the side).

### Home

- **A greeting with your name** (Settings > Look > Home page), then shortcuts to what you play most.
- **Weekly Mix** (the same on every device) and up to five **Daily Mixes**, one for each genre you play most: half your own tracks, half new ones, kept for the day.
- **Replay** and, from December 1 to the end of January, **Rewind** cards.
- **YouTube Music's shelves and charts** for your [content country](#settings): new releases, moods, top artists and videos. **See all** opens a whole shelf.
- **Your layout:** Settings > Look > Home page shows or hides shortcuts, recently played, favorites and the discover shelves; the same page docks the Now playing panel, makes the sidebar compact and more.

### Search

- Type and pick: **All** shows songs, videos, artists, albums and playlists together, the best match first; the tabs narrow it down.
- **A YouTube link** pasted in the box plays that song or video.
- **Search a list:** many songs at once ("song A, song B, ...").
- **Genres and moods** below the box: a page and a radio for each.
- A song tapped in the results plays with similar songs after it.

### Library

- **Your collection:** Favorites, your playlists, the radio playlist, followed artists, saved albums and YouTube playlists. **New playlist** makes one; **Recently played** and **History** list what you heard.
- **The heart** on any song adds it to Favorites. The same song on another release (single, album) counts once.
- **Select many:** pick tracks in a list, then **Play** or **...**: to the queue, a playlist, Favorites, downloads, the server, hide or remove them.
- **From Spotify:** Settings > Library > [Import from Spotify](#spotify-import).

### Playing

- **The player bar** shows the song playing; tap it for **Now Playing**, full screen with the cover or the video.
- **Queue:** what you add plays before the rest, **Play next** before everything. Drag rows to reorder; on a phone swipe a row for its actions. **Steer** turns the radio towards a genre ("over to jazz", "more rock").
- **Radio** on any song starts an endless radio, also kept as the [radio playlist](#radio-playlist). When a queue ends, a radio carries on from the last song.
- **Lyrics:** timed, the line being sung highlighted, also full screen.
- **Video:** switch between Audio and Video at any time from the same point; pick the quality; cinema mode, full screen, or the floating mini player (on a computer it can pop out into its own window, and the small one is resized by its left edge).
- **Sleep timer:** in some minutes, or at the end of the track.
- **Podcasts and Live** tabs: YouTube's podcasts with their episodes, and 24/7 live streams. Recently played stations and shows can be taken off the list one by one, or all at once.

### Profile

- **Replay:** your most played tracks, artists and genres for today, this week, this month, this year or any period. **Share** makes a picture.
- **Rewind:** your year as a story of cards (hold to pause), and a vertical video to share.

### Offline

- **Download** on a song, album or playlist; the **Offline** tab plays them without a connection. Folder and space: Settings > Library > Downloads.
- **Your files:** audio files of your own from a folder you pick, with their tags (**Edit info** changes them).
- **On the server:** music kept on the server for every account. **Upload to the server** sends a file of yours; **Save on the server** keeps a YouTube song there. See [Music files on the server](#music-files-on-the-server).

### Devices and rooms

- **Devices** (connected to a server over HTTPS): what plays where. Move the music to another device, or use this one as a remote. The lock screen and the notification follow the device that plays.
- **Rooms:** open your queue to the people around you. They ask to join, you accept, then they add songs and vote to skip. The music plays only on your device.

### Settings

- **General:** the server this app uses (or **This computer**, and on a computer **Use this computer as a server**, preview), your account (and the users, for an admin), language, content country, **Update the app**.
- **Look:** dark or light theme, the rainbow or an accent colour, the layout (panels, sidebar, album column) and the Home page with your name.
- **Listening:** the same volume for every track, gapless playback, Android Auto (on a phone), genres and Last.fm.
- **Library:** downloads (folder, space), backup (export and import), import from Spotify.
- **Advanced:** **Export logs** for a bug report; YouTube's engine (yt-dlp: update, stable or nightly); **Restart the server** (owner and admins, on Docker).

### Phone, car and TV

- **Swipes:** on the player bar, left for the next song, right for the previous one. On a tab's page, sideways to the tab beside it; each tab comes back where you left it.
- **Lock screen and notification** with the song's controls, also when another device plays.
- **Android:** video goes on in a small window when you leave the app; **Share > Musikava** from the YouTube app plays a link.
- **[Android Auto](#android-auto)** and **[CarPlay](#carplay):** favorites, playlists, recently played and the queue with covers, and buttons for favorite, radio, lyrics, shuffle and repeat. Audio only in the car.
- **Android TV:** the same APK, with an interface for the remote.

## How it works

The server asks YouTube Music for the catalog ([youtubei.js](https://github.com/LuanRT/YouTube.js)) and YouTube for the streams (its API directly, [yt-dlp](https://github.com/yt-dlp/yt-dlp) as the fallback). Stream links are tied to the address that asked for them, so the server proxies the bytes (with HTTP Range, for instant seeking). HD video is downloaded and merged with FFmpeg into a cache. The library lives in SQLite (`musikava.db`).

Every app works in one of two ways:

| | On its own | Connected to your server (**Settings > Server**) |
|---|---|---|
| Library | On the device | On the server, the same on every device, one account per person |
| Who asks YouTube | The device | The server |
| Video | Computers: yes. Phones: audio only | Yes |
| Devices as remotes, live changes | No | Yes, over [HTTPS](#https) |
| Server out of reach | Nothing changes | The apps go on from their own copy of the library and send the changes later |

The computer apps run the same server inside themselves, with their own yt-dlp, Deno and FFmpeg. On Windows the app is a small Tauri shell over Windows' own WebView2, with the app's code in a Node fetched at the first start; on Linux and macOS there are two builds, Electron and the same light shell (preview). The phone apps run the server's code in the app and fetch audio straight from YouTube.

## Install

Downloads are in [the latest release](https://github.com/yourboiava/musikava/releases/latest).

| Platform | File | Tested |
|---|---|---|
| Android 7+ (phone, TV, Auto) | `...-Android.apk` | Yes |
| Windows 10/11 | `Musikava-Setup-<version>-Windows-x64.exe` | Yes |
| Linux x64 / arm64 | `...-Linux-x64.AppImage`, `.deb` | **No** |
| Linux x64 / arm64, light (preview) | `Musikava-Lite-Setup-...-Linux-x64.deb`, `.rpm` | **No** |
| macOS 12+ (Apple silicon / Intel) | `...-macOS-arm64.dmg`, `...-macOS-x64.dmg` | **No** |
| macOS 11+, light (preview) | `Musikava-Lite-Setup-...-macOS-universal.dmg` | **No** |
| iPhone | `...-iOS.ipa` (not signed) | **No** |
| Server | `ghcr.io/yourboiava/musikava:latest` | Yes |

### Android

Download the APK on the phone and open it. Allow installing from the browser when asked; if Play Protect warns, **More details > Install anyway**. It installs as `app.musikava.android`, a separate app from the original Musike and from this fork's builds before 1.0 (`app.musike.android.fork`, which can be uninstalled once the library is on a server or exported). To update, install the new APK over the old one: the library stays.

On Android TV install the same APK (a file manager or `adb install`): it switches to a remote-friendly interface by itself.

To open YouTube links in Musikava: **Settings > Apps > Musikava > Open by default > Add links** (turn off **Open supported links** in the YouTube app first).

### Windows

Run `Musikava-Setup-<version>-Windows-x64.exe`. It installs for your user only (no admin), about 4 MB: a Tauri shell over Windows' own WebView2 (installed by itself if missing). "Windows protected your PC": **More info > Run anyway** (the installer isn't code-signed). On first start the app downloads Node, then yt-dlp, Deno and FFmpeg. Data lives in `%APPDATA%\Musikava` (moved from `%APPDATA%\Musike` at the first start of 1.0), never deleted by updates or uninstalling.

**From 1.1 or earlier:** **Settings > Update the app** (or the popup) offers 1.2. Installing it removes the Electron app and the light app ("Musikava Lite") by itself, keeping the library, the downloads and the server it connects to. Coming from the Electron app, sign in to the server once more; this computer's own settings not saved to an account (theme, for one) start over, and a Last.fm key must be entered again. Coming from the light app, nothing changes. The Electron app for Windows is no longer built.

### Linux

> **Not tested.** Built by CI from the same code as the Windows app, never run on a Linux PC by this fork. Reports are welcome in [Issues](https://github.com/yourboiava/musikava/issues).

Two builds: the Electron app below, and the **light app (preview)**, the Windows app's shell over WebKitGTK: `sudo apt install ./Musikava-Lite-Setup-*-Linux-x64.deb` (or the `.rpm`; `arm64` for ARM). It needs WebKitGTK 4.1 (Ubuntu 22.04, Debian 12, Fedora 36 and later) and downloads Node at the first start. Both share the same data: don't run both at once.

- **AppImage** (any distribution): `chmod +x Musikava-Setup-*-Linux-x64.AppImage` and run it. On Ubuntu 22.04 and later it may need FUSE 2: `sudo apt install libfuse2` (`libfuse2t64` on 24.04).
- **.deb** (Debian, Ubuntu, Mint): `sudo apt install ./Musikava-Setup-*-Linux-x64.deb`, then **Musikava** in the app menu.
- ARM computers (Raspberry Pi and the like): the `arm64` files.

Like the Windows app it downloads yt-dlp, Deno and FFmpeg on first start.

### macOS

> **Not tested.** Built by CI from the same code as the Windows app (`arm64` for Apple silicon, `x64` for Intel), never run on a Mac by this fork.

Open the .dmg and drag Musikava to Applications. The app is only ad-hoc signed (no Apple Developer ID): the first time, right click > **Open**, or **System Settings > Privacy & Security > Open Anyway**. New versions are offered in **Settings > Update the app** (the .dmg for this Mac's processor); install it over the old app.

**Light app (preview):** `Musikava-Lite-Setup-<version>-macOS-universal.dmg`, one file for both processors, the Windows app's shell over the Mac's own WebKit. Same steps; it downloads Node at the first start and shares the Electron app's data: don't run both at once.

### iPhone

> **Not tested on an iPhone.** CI builds it on a Mac and only checks that it opens in the iOS Simulator. Same app as Android, without Android TV and YouTube link sharing.

The IPA isn't signed: iOS installs only apps signed by Apple or by your own Apple ID. You sign it yourself, from a Windows PC or a Mac, with a free Apple ID. The easiest tool is [Sideloadly](https://sideloadly.io):

1. **On Windows, install iTunes and iCloud from Apple's website** (not the Microsoft Store versions): Sideloadly needs their drivers to see the iPhone. On a Mac nothing is needed.
2. Install and open **Sideloadly**. Connect the iPhone with a cable, unlock it and tap **Trust** on the iPhone when asked.
3. Drag `Musikava-Setup-<version>-iOS.ipa` onto Sideloadly, type your Apple ID email and press **Start**. Enter your Apple ID password (and the code Apple sends, with two-factor authentication). A spare Apple ID works too.
4. On the iPhone, with iOS 16 or later: **Settings > Privacy & Security > Developer Mode**, turn it on and restart.
5. **Settings > General > VPN & Device Management**, tap your Apple ID under *Developer App* and **Trust**.
6. Open Musikava. Downloads go to its folder in the Files app (**On My iPhone > Musikava**).

Limits of a free Apple ID: **the app stops opening after 7 days** (sign it again the same way: the data stays), and at most 3 apps signed like this at once. [AltStore](https://altstore.io) does the same and renews the signature by itself when the computer running AltServer is on the same Wi-Fi. A paid Apple developer account (99 USD a year) makes the signature last a year.

Without signing anything, a server's page can be added to the Home Screen from Safari (**Share > Add to Home Screen**), with less background playback.

### Docker

For a home server or a NAS (amd64, arm64). The image has yt-dlp, Deno and FFmpeg inside. Download [docker-compose.yml](docker-compose.yml) into a folder of its own, then:

```bash
docker compose up -d        # open https://<server> and create the admin
docker logs musikava        # the setup code the admin form asks for
docker compose pull && docker compose up -d   # update
```

It starts Musikava, the proof-of-origin service for yt-dlp and [Caddy](https://caddyserver.com) in front, for **https out of the box**: no domain needed (see [HTTPS](#https)). Caddy wants ports 80 and 443 on the server; if something already uses them, put other ones in a `.env` file next to `docker-compose.yml`:

```bash
MUSIKAVA_HTTP_PORT=10080
MUSIKAVA_HTTPS_PORT=10443
```

The file is commented; uncomment `build: .` in it to build the image from source (`docker compose up -d --build`).

**Behind a VPN:** put Musikava and `pot` in the network of a VPN container such as [gluetun](https://github.com/qdm12/gluetun), which then publishes the port, `"127.0.0.1:4180:4180"` for Caddy (`pot` is then at `127.0.0.1:4416`). Keep the VPN key in `.env`, never in the compose file.

```yaml
  gluetun:
    image: qmcgaw/gluetun
    cap_add: [NET_ADMIN]
    devices: [/dev/net/tun:/dev/net/tun]
    environment:
      VPN_SERVICE_PROVIDER: <your provider>
      VPN_TYPE: wireguard
      WIREGUARD_PRIVATE_KEY: ${WIREGUARD_PRIVATE_KEY}
    ports: ["127.0.0.1:4180:4180"]
  musikava:
    network_mode: "service:gluetun"   # and no ports: of its own
```

A VPN exit gets YouTube's bot check more often than a home connection; the `pot` service helps. Recreate Musikava when gluetun is recreated.

> Run it at home, not on a VPS: YouTube blocks datacenter addresses. Don't expose it to the internet without accounts and HTTPS.

## Guides

### Accounts

With `MUSIKAVA_AUTH=on` everyone signs in and has their own library.

- **First visit:** create the admin with the **setup code** printed in the server's log. Without it nobody else can take the admin account first.
- **Settings > Users:** the admin creates accounts (a temporary password, changed at first sign-in) and resets forgotten passwords. There is no email reset.
- The first admin is the owner and can't be demoted. A forgotten owner password: `docker compose exec musikava node server.mjs reset-password <username>`.
- Passwords are stored as scrypt hashes; sessions last 30 days from last use; sign-in attempts are slowed down after 5 failures and logged (`"event":"login_failed"`).
- The server refuses cross-origin writes, sends a strict CSP, and stream links for apps are signed per track. Behind a reverse proxy set `MUSIKAVA_TRUST_PROXY`.

### HTTPS

Over https, the devices of one account stay in step (what's playing, on which device, skipping from any of them) and rooms work through the server. Caddy makes its own certificate authority and, the first time the server is visited at an address (`192.168.1.10`, `musikava.lan`...), a certificate for it. Each device trusts that authority **once**, then every certificate it makes is fine, including later ones:

1. Open `http://<server>/musikava-ca.crt` on the device (or `https://<server>/musikava-ca.crt`, accepting the warning) and save the file.
2. Install it:
   - **Android:** Settings > Security > More security settings > Encryption & credentials > Install a certificate > **CA certificate** (names vary by phone: search "CA certificate" in Settings).
   - **iPhone:** open the downloaded profile in Settings > **Profile Downloaded** > Install, then Settings > General > About > **Certificate Trust Settings** and turn it on.
   - **Windows:** double-click the file > Install Certificate > Current User > **Trusted Root Certification Authorities**. The Musikava app and Chrome or Edge use it; Firefox has its own list (Settings > Privacy & Security > Certificates > View Certificates > Authorities > Import).
   - **macOS:** double-click it, then in Keychain Access set it to **Always Trust**. **Linux:** `sudo cp musikava-ca.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates`.
3. Connect the app to `https://<server>` (Settings > Server).

A browser that only needs to open the page can also just accept the warning once. The authority lives in the `caddy-data` volume: delete it and every device must trust the new one.

**Your own certificate.** In `docker-compose.yml`, at the end of the Caddyfile: with a domain that points to the server and ports 80 and 443 open to the internet, put the domain in place of `https://` and delete the `tls internal` block (Caddy gets a Let's Encrypt certificate and renews it); with certificate files, replace that block with `tls /certs/cert.pem /certs/key.pem` and mount `./certs`. Then no device needs to install anything. Behind a reverse proxy of your own instead (Traefik, nginx), remove the `caddy` service and set `MUSIKAVA_TRUST_PROXY` to the proxy's address.

The proxy must pass WebSocket connections for `/api/sync`. Plain `http://` still works at home, without devices in step.

### Radio playlist

Every radio also makes a playlist, **Radio from ...**, third in Your collection. Tick the tracks you like, **Regenerate** replaces the rest with tracks from the radios of the kept ones, **Save** keeps only the ticked ones as a normal playlist. One radio playlist at a time: a new radio replaces it, asking first if you changed it.

### Genres

YouTube Music doesn't tag genres, so Musikava asks [MusicBrainz](https://musicbrainz.org) and [ListenBrainz](https://listenbrainz.org) (free, no key) and orders the results by YouTube Music's plays. You get the genres in your statistics, a page and a radio for any genre, a radio moving from one genre to another, and **Steer** in the queue ("over to jazz", "more rock"). [Last.fm](https://www.last.fm) is optional and needs a Pro account since December 2026: `MUSIKAVA_LASTFM_KEY` on a server, or **Settings > Genres** in an app on its own. MusicBrainz data is CC BY-NC-SA: not for commercial use.

### Downloads

In the Android, iPhone, Windows, Linux and macOS apps: **Download** on a track, album or playlist; the **Offline** tab has them all and they play without a connection.

- **Where:** **Settings > Downloads > Pick a folder** (Android: any folder or the SD card; desktop: any folder). iPhone: Musikava's folder in the Files app.
- **Layout:** `Musikava/<Artist>/<Album>/01 - <Title>.m4a`, a `.m3u8` per playlist, readable by any player. Kept when the app is uninstalled (not on the iPhone).
- **Space:** a quota per device (2048 MB at first), in Settings.
- **Your own music:** audio files from a folder of yours show in **Offline > Your files**.
- From the server when connected to one, straight from YouTube otherwise.

### Music files on the server

Music kept on the server, for every account: **Offline > On the server**. Two ways in:

- **Your own files:** **Upload to the server** in a file's menu (Offline > Your files), from any device, in pieces of 4 MB (big files too). Or copy them by hand into the music folder: the server reads it at start and every 15 minutes.
- **YouTube tracks:** **Save on the server** in a track's menu: the server downloads it and plays it from its disk from then on.

They play on every device, download like any track, and go in favorites and playlists next to YouTube tracks. Each file says who put it there. The same file sent again by the same person updates the one already there instead of adding a copy. A file of your own without an artist or a cover in its tags gets them from the same song on YouTube Music (same title, and same artist when the file has one), once, as an edit you can change; with no match the artist shows N/A. **Album artist** in Edit info is for compilations: one name for every track ("Various artists") keeps them in one album instead of one per artist. The one who uploaded a file (or an admin) can edit its info and cover, or delete it. A file of your own on a phone plays on another device only once it's on the server. Off until both folders are set (and the library is in SQLite, the default):

```yaml
    volumes:
      - /media/music:/music   # uploads and your own files
      - /media/saved:/saved   # tracks saved from YouTube
    environment:
      MUSIKAVA_MUSIC_DIR: "/music"
      MUSIKAVA_SAVED_DIR: "/saved"
```

The container runs as user 1000: `sudo chown -R 1000:1000 /media/music /media/saved` on the host.

### Spotify import

1. **Settings > Import from Spotify > Open Exportify**, sign in and **Export All** (a zip of CSV files).
2. **Choose file** in Musikava and pick the zip.
3. Each song is matched on YouTube Music by title, artist and length; songs not found are listed. Playlists stay playlists, Liked Songs become Favorites, nothing is deleted. A big library takes a while (about 20 minutes for thousands of songs) and can be stopped and resumed.

### Backup and moving

**Settings > Your data > Export** saves a `.musikava.json` with the library and every play; **Import** reads it on any Musikava, merging (default, never deletes) or replacing. The server also keeps a copy of `musikava.db` every day in `<data>/backups` (7 by default, `MUSIKAVA_BACKUPS`); to restore one, stop the server and copy it over `musikava.db`. Copy the data folder elsewhere too: the daily copies don't survive a lost disk.

### Android Auto

Musikava shows up among the car's media apps with favorites, playlists, recently played, the queue and buttons for favorite, radio, lyrics, shuffle and repeat. Audio only in the car. Once, on the phone:

1. Open Android Auto's settings (search "Android Auto" in Settings).
2. Tap **Version** about 10 times to turn on Android Auto's developer mode.
3. Three-dot menu > **Developer settings** > **Unknown sources** on.
4. Reconnect to the car.

To have Musikava start by itself in the car, allow what **Settings > Android Auto** in Musikava lists (display over other apps, no battery limits). With the phone locked it starts once you unlock it. The same page keeps a log of the car's requests.

### CarPlay

The iPhone app has the same as Android Auto, but iOS shows it in the car only if it's signed with Apple's CarPlay audio permission (`com.apple.developer.carplay-audio`), which Apple grants to paid developer accounts on request. With one, sign it with `mobile/ios/App/App/CarPlay.entitlements`. Not tried in a car.

## Configuration

Server environment variables, all optional:

| Variable | Default | Use |
|---|---|---|
| `PORT` / `HOST` | `4180` / `0.0.0.0` | Where it listens |
| `MUSIKAVA_AUTH` | | `on`: [accounts](#accounts) |
| `MUSIKAVA_TRUST_PROXY` | | Behind a reverse proxy: `true` or its addresses (`172.16.0.0/12`) |
| `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY` | | To reach the internet through a proxy (also for yt-dlp). Without them the computer apps use the system's proxy: Windows' settings, `netsh winhttp set proxy`, a PAC script (Electron), the desktop's settings on Linux. HTTP proxies only, not SOCKS |
| `MUSIKAVA_ALLOWED_ORIGINS` | | Other public addresses, for proxies that rewrite `Host` |
| `MUSIKAVA_LANG` | `en` | Default language: `en`, `it`, `de`, `fr`, `es`, `pt-BR`, `vi` |
| `MUSIKAVA_LOCATION` | the system's country, else `US` | Country for YouTube Music results (`IT`, `US`); each account can pick its own in Settings > General > Content country |
| `MUSIKAVA_DIRECT_AUDIO` | `first` | `off`: yt-dlp first instead of YouTube's API (slower) |
| `MUSIKAVA_DATA_DIR` | `/data` in Docker | Library folder |
| `MUSIKAVA_CACHE_DIR` | `/cache` in Docker | Video and audio cache |
| `MUSIKAVA_CACHE_MAX_MB` | `2048` | Cache size |
| `MUSIKAVA_VIDEO_MAX_HEIGHT` | `1080` | Highest video quality (`2160` for 4K) |
| `MUSIKAVA_BACKUPS` | `7` | Daily library copies kept (0: none) |
| `MUSIKAVA_LIBRARY` | automatic | `sqlite` or `json` |
| `MUSIKAVA_MUSIC_DIR` / `MUSIKAVA_SAVED_DIR` | | [Music files on the server](#music-files-on-the-server): uploads and own files / tracks saved from YouTube |
| `MUSIKAVA_LASTFM_KEY` | | Last.fm key (Pro), optional |
| `MUSIKAVA_UPDATE_REPO` | `yourboiava/musikava` | Repository whose builds the server keeps for **Update the app** (empty: off) |
| `MUSIKAVA_UPDATE_PLATFORMS` | all | Builds the server keeps, comma separated: `android`, `windows`, `windowsLite`, `linux`, `linuxLite`, `macArm64`, `macX64`, `macLite`, `ios` (e.g. `android,windows`). The others aren't downloaded, and their files are removed. From 1.2 `windowsLite` is the Windows app under the name light apps up to 1.1 look for |
| `MUSIKAVA_UPDATE_CHANNEL` | `release` | `community`: the `community-build` prerelease, rebuilt on every push to `community` (for a test server) |
| `YTDLP_CHANNEL` | | `stable` or `nightly`: keeps yt-dlp updated |
| `YTDLP_EXTRA_ARGS` | | Extra yt-dlp flags (pot provider, cookies) |
| `YTDLP_PATH` / `MUSIKAVA_BIN_DIR` | automatic | Tool locations |
| `LOG_LEVEL` | `warn` | `info`, `debug`, `error` |

## Troubleshooting

- **Songs stop playing, "YouTube refused the stream":** **Settings > Update** yt-dlp, or pick the Nightly channel.
- **"Prove you're not a bot":** mostly VPNs and shared networks. Run the `pot` service, try another VPN server, or on mobile data toggle airplane mode. Musikava retries the track after a minute instead of skipping.
- **Slow starts through the server:** `docker compose logs --since 1h musikava | grep "slow stream start"`. High `heldMs` means YouTube holding the VPN's address back; high `resolveMs` means yt-dlp, so keep `MUSIKAVA_DIRECT_AUDIO` on.
- **A browser tab doesn't start playing from another device:** browsers need one click on the page after each reload; the tab says **Click to play here**.
- **Video mode shows the cover instead of a video:** Musikava found no official video for that song. It takes the artist's own upload, or a label's upload titled with the artist and "Official Video"; fan uploads, covers, lyric and live videos are left out, so the song keeps playing as audio.
- **Something went wrong:** **Settings > Advanced > Export log** saves the last 24 hours of the device (and of the server, for an admin) as a text file, all of it or only warnings and errors. Attach it to the issue.
- **Android, iPhone, Linux and macOS issues:** open an [issue](https://github.com/yourboiava/musikava/issues), with Settings > Android Auto's log for the car.

## Development

```bash
pnpm install
pnpm dev                             # server on :4180 and the web app
pnpm typecheck
pnpm --filter ./server test
pnpm --filter musikava-desktop-lite dist    # Windows installer (Tauri: Rust and the MSVC tools)
pnpm --filter musikava-desktop dist:linux   # Electron for Linux (dist:mac for macOS)
pnpm --filter @musikava/mobile apk          # Android (JDK 21 + Android SDK)
pnpm --filter @musikava/mobile ipa          # iPhone (Mac with Xcode)
```

| Folder | What |
|---|---|
| `server/` | Fastify 5, youtubei.js, yt-dlp: catalog, streams, library (SQLite), accounts, sync |
| `web/` | React 19, Vite, Tailwind 4, Zustand: the app on every platform (`native/` for the phones, `tv/` for Android TV) |
| `desktop/` | The computer app's main process (server built in, windows, downloads), run by Electron on Linux and macOS |
| `desktop-lite/` | Tauri shell that runs `desktop/` in Node with Electron's API stood in for: the Windows app, and the light Linux and macOS apps |
| `mobile/` | Capacitor 8: Android (Auto, TV) and iOS (CarPlay) |

To profile the Windows app, start it with `MUSIKAVA_DEBUG_PORT=9333` and open `http://127.0.0.1:9333` in Chrome or Edge (DevTools on the app's page).

CI (`.github/workflows`) builds the APK, the Windows app (`windows-lite.yml`), the Linux and macOS apps (Electron, and light in `lite-unix.yml`) and the IPA on every push to `local` and `community`; builds of `community` also go to the `community-build` prerelease. Every API route is in `server/src/app.ts`. To add a language, copy `web/src/i18n/pt.ts`, list it in `web/src/i18n/index.ts` and add the server messages in `server/src/i18n.ts`.

Ideas and bugs for this fork: [Issues](https://github.com/yourboiava/musikava/issues). For the original app: [Musike's](https://github.com/Ernani1234/musike/issues).

## Legal notice

Musikava is for **personal and educational use**. Playing YouTube content without ads goes against [YouTube's Terms of Service](https://www.youtube.com/t/terms). Don't offer it as a public service, don't monetize it, and respect the artists' rights. It doesn't host or distribute YouTube content beyond the local cache of whoever runs it.

## License

[MIT](LICENSE) © 2026 Ernani Neto
