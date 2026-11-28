const express = require('express');
const path = require('path');
const yts = require('yt-search');
const { getTracks } = require('spotify-url-info')(globalThis.fetch);

const app = express();
const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');

app.use(express.static(publicDir));

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Helper: Fetch an active Audius API host dynamically
async function getAudiusHost() {
  try {
    const res = await fetch('https://api.audius.co');
    const json = await res.json();
    const hosts = json?.data || [];
    if (hosts.length) {
      return hosts[Math.floor(Math.random() * hosts.length)];
    }
  } catch {}
  return 'https://discoveryprovider.audius.co';
}

// Helper: Search Audius for direct MP3 stream URLs
async function searchAudius(query, limit = 15) {
  const host = await getAudiusHost();
  const url = `${host}/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=RetroCDWalkman`;
  const res = await fetch(url);
  if (!res.ok) return [];

  const json = await res.json();
  const tracks = json?.data || [];

  return tracks.slice(0, limit).map(t => {
    const secs = Number(t.duration) || 0;
    const mins = Math.floor(secs / 60);
    const remSecs = String(secs % 60).padStart(2, '0');

    return {
      id: t.id,
      title: t.title || 'Untitled',
      author: t.user?.name || 'Unknown Artist',
      duration: secs ? `${mins}:${remSecs}` : '',
      thumbnail: t.artwork?.['480x480'] || t.artwork?.['150x150'] || 'https://cdn-icons-png.flaticon.com/512/26/26365.png',
      streamUrl: `${host}/v1/tracks/${t.id}/stream?app_name=RetroCDWalkman`
    };
  });
}

// 1. Song Search: GET /search?q=song+name
app.get('/search', async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: 'Missing query' });

  try {
    const tracks = await searchAudius(query, 15);
    if (!tracks.length) {
      return res.status(404).json({ error: 'No playable tracks found for that search.' });
    }
    res.json({ tracks });
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

// 2. Playlist Loader (Spotify or YouTube playlist -> Audius MP3 streams): GET /playlist?url=...
app.get('/playlist', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'Missing playlist URL' });

  try {
    let rawItems = [];
    let playlistTitle = 'Imported Playlist';

    if (url.includes('spotify.com/playlist')) {
      const spotifyTracks = await getTracks(url);
      playlistTitle = 'Spotify Playlist';
      rawItems = spotifyTracks.slice(0, 25).map(item => {
        const artist = item.artist || (item.artists && item.artists[0]?.name) || '';
        return `${item.name} ${artist}`.trim();
      });
    } else if (url.includes('youtube.com') || url.includes('youtu.be')) {
      const listMatch = url.match(/[?&]list=([^&#]+)/);
      if (!listMatch) return res.status(400).json({ error: 'Invalid YouTube playlist link' });
      const ytPlaylist = await yts({ listId: listMatch[1] });
      playlistTitle = ytPlaylist.title || 'YouTube Playlist';
      rawItems = ytPlaylist.videos.slice(0, 25).map(v =>
        v.title.replace(/\(Official.*?\)|\[Official.*?\]/gi, '').trim()
      );
    } else {
      return res.status(400).json({ error: 'Paste a valid Spotify or YouTube playlist link.' });
    }

    const matched = await Promise.all(
      rawItems.map(async (q) => {
        try {
          const results = await searchAudius(q, 1);
          return results[0] || null;
        } catch {
          return null;
        }
      })
    );

    const tracks = matched.filter(Boolean);
    if (!tracks.length) {
      return res.status(404).json({ error: 'No matching audio streams found for this playlist.' });
    }

    res.json({ name: playlistTitle, tracks });
  } catch (err) {
    console.error('Playlist error:', err);
    res.status(500).json({ error: 'Could not load playlist. Make sure it is Public.' });
  }
});

app.listen(PORT, () => {
  console.log(`Retro CD Walkman running on port ${PORT}`);
});
