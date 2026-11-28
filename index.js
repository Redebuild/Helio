const express = require('express');
const path = require('path');
const yts = require('yt-search');
const ytdl = require('@distube/ytdl-core');
const { getTracks } = require('spotify-url-info')(globalThis.fetch);

const app = express();
const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, 'public');

app.use(express.static(publicDir));

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// 1. Reliable Song Search: GET /search?q=song+name
app.get('/search', async (req, res) => {
  const query = req.query.q;
  if (!query) return res.status(400).json({ error: 'Missing query' });

  try {
    const r = await yts(query);
    const tracks = r.videos.slice(0, 12).map(v => ({
      id: v.videoId,
      title: v.title,
      author: v.author.name,
      duration: v.timestamp,
      thumbnail: v.thumbnail,
      streamUrl: `/stream?id=${v.videoId}`
    }));
    res.json({ tracks });
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

// 2. Direct Background-Playable Audio Stream: GET /stream?id=VIDEO_ID
app.get('/stream', async (req, res) => {
  const videoId = req.query.id;
  if (!videoId) return res.status(400).send('Missing video ID');

  try {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const info = await ytdl.getInfo(url);
    const format = ytdl.chooseFormat(info.formats, {
      quality: 'highestaudio',
      filter: 'audioonly'
    });

    if (!format || !format.url) {
      return res.status(404).send('No audio stream available');
    }

    // Forward Range headers so seeking & mobile background playback work smoothly
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    };
    if (req.headers.range) {
      headers.Range = req.headers.range;
    }

    const upstream = await fetch(format.url, { headers });
    res.status(upstream.status);

    ['content-type', 'content-length', 'content-range', 'accept-ranges'].forEach(h => {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    });

    if (!upstream.body) return res.end();

    const { Readable } = require('stream');
    Readable.fromWeb(upstream.body).pipe(res);
  } catch (err) {
    console.error('Stream error:', err.message);
    res.status(500).send('Stream failed');
  }
});

// 3. Playlist Loader (YouTube or Spotify): GET /playlist?url=PLAYLIST_URL
app.get('/playlist', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'Missing playlist URL' });

  try {
    if (url.includes('youtube.com') || url.includes('youtu.be')) {
      const listMatch = url.match(/[?&]list=([^&#]+)/);
      if (!listMatch) return res.status(400).json({ error: 'Invalid YouTube playlist link' });

      const playlist = await yts({ listId: listMatch[1] });
      const tracks = playlist.videos.map(v => ({
        id: v.videoId,
        title: v.title,
        author: v.author.name,
        duration: v.timestamp,
        thumbnail: v.thumbnail,
        streamUrl: `/stream?id=${v.videoId}`
      }));
      return res.json({ name: playlist.title || 'YouTube Playlist', tracks });
    }

    if (url.includes('spotify.com/playlist')) {
      const spotifyTracks = await getTracks(url);
      const batch = spotifyTracks.slice(0, 30);

      const matched = await Promise.all(
        batch.map(async (item) => {
          const artist = item.artist || (item.artists && item.artists[0]?.name) || '';
          try {
            const searchRes = await yts(`${item.name} ${artist} audio`);
            const top = searchRes.videos[0];
            if (!top) return null;
            return {
              id: top.videoId,
              title: item.name,
              author: artist || top.author.name,
              duration: top.timestamp,
              thumbnail: top.thumbnail,
              streamUrl: `/stream?id=${top.videoId}`
            };
          } catch {
            return null;
          }
        })
      );

      return res.json({ name: 'Spotify Playlist', tracks: matched.filter(Boolean) });
    }

    res.status(400).json({ error: 'Paste a valid YouTube or Spotify playlist link.' });
  } catch (err) {
    console.error('Playlist error:', err);
    res.status(500).json({ error: 'Could not load playlist. Make sure it is Public.' });
  }
});

app.listen(PORT, () => {
  console.log(`Retro CD Walkman running on port ${PORT}`);
});
