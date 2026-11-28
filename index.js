const express = require('express');
const path = require('path');
const yts = require('yt-search');
const { getTracks } = require('spotify-url-info')(globalThis.fetch);

const app = express();
const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');

// Public music stream API mirrors (no API key required)
const STREAM_APIS = [
  'https://saavn.dev/api',
  'https://jiosaavn-api-privatecvc2.vercel.app'
];

app.use(express.static(publicDir));

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Helper: Fetch direct MP4/M4A audio stream URLs for a search query
async function searchAudioStreams(query, limit = 12) {
  for (const base of STREAM_APIS) {
    try {
      const res = await fetch(`${base}/search/songs?query=${encodeURIComponent(query)}&limit=${limit}`);
      if (!res.ok) continue;
      const json = await res.json();
      const results = json?.data?.results || json?.results || [];
      if (!results.length) continue;

      return results
        .map(song => {
          const downloads = song.downloadUrl || [];
          // Pick highest available bitrate (320kbps or 160kbps)
          const bestAudio =
            downloads.find(d => d.quality === '320kbps') ||
            downloads.find(d => d.quality === '160kbps') ||
            downloads[downloads.length - 1];

          const images = song.image || [];
          const bestImg = images[images.length - 1]?.url || images[images.length - 1]?.link || '';

          const artistName =
            song.artists?.primary?.map(a => a.name).join(', ') ||
            song.primaryArtists ||
            'Unknown Artist';

          const secs = Number(song.duration) || 0;
          const mins = Math.floor(secs / 60);
          const remSecs = String(secs % 60).padStart(2, '0');

          return {
            id: song.id,
            title: decodeEntities(song.name || song.title || 'Untitled'),
            author: decodeEntities(artistName),
            duration: secs ? `${mins}:${remSecs}` : '',
            thumbnail: bestImg,
            streamUrl: bestAudio?.url || bestAudio?.link || ''
          };
        })
        .filter(t => t.streamUrl);
    } catch {
      // Try next mirror
    }
  }
  return [];
}

function decodeEntities(str) {
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&');
}

// 1. Single Song Search: GET /search?q=song+name
app.get('/search', async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: 'Missing search query' });

  try {
    const tracks = await searchAudioStreams(query, 15);
    if (!tracks.length) {
      return res.status(404).json({ error: 'No audio streams found for that search.' });
    }
    res.json({ tracks });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Search failed' });
  }
});

// 2. Playlist Loader (Spotify or YouTube link -> Direct Audio Streams): GET /playlist?url=...
app.get('/playlist', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'Missing playlist URL' });

  try {
    let rawItems = [];
    let playlistTitle = 'Imported Playlist';

    // Case A: Spotify Public Playlist URL
    if (url.includes('spotify.com/playlist')) {
      const spotifyTracks = await getTracks(url);
      playlistTitle = 'Spotify Playlist';
      rawItems = spotifyTracks.slice(0, 30).map(item => {
        const artist = item.artist || (item.artists && item.artists[0]?.name) || '';
        return {
          query: `${item.name} ${artist}`.trim(),
          fallbackTitle: item.name,
          fallbackArtist: artist
        };
      });
    }
    // Case B: YouTube Playlist URL
    else if (url.includes('youtube.com') || url.includes('youtu.be')) {
      const listMatch = url.match(/[?&]list=([^&#]+)/);
      if (!listMatch) {
        return res.status(400).json({ error: 'Invalid YouTube playlist link (missing list= ID)' });
      }
      const ytPlaylist = await yts({ listId: listMatch[1] });
      playlistTitle = ytPlaylist.title || 'YouTube Playlist';
      rawItems = ytPlaylist.videos.slice(0, 30).map(v => ({
        query: v.title.replace(/\(Official.*?\)|\[Official.*?\]/gi, '').trim(),
        fallbackTitle: v.title,
        fallbackArtist: v.author.name
      }));
    } else {
      return res.status(400).json({ error: 'Paste a valid Spotify or YouTube playlist link.' });
    }

    // Match each track to a direct background-playable audio stream
    const resolvedTracks = await Promise.all(
      rawItems.map(async (item) => {
        const matches = await searchAudioStreams(item.query, 1);
        if (!matches.length) return null;
        return matches[0];
      })
    );

    const tracks = resolvedTracks.filter(Boolean);
    if (!tracks.length) {
      return res.status(404).json({ error: 'Could not find playable audio streams for this playlist.' });
    }

    res.json({ name: playlistTitle, tracks });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load playlist. Make sure the playlist is Public.' });
  }
});

app.listen(PORT, () => {
  console.log(`Retro CD Walkman server running on port ${PORT}`);
});
