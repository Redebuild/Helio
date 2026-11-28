const express = require('express');
const yts = require('yt-search');
const { getTracks } = require('spotify-url-info')(globalThis.fetch);

const app = express();
const PORT = 3000;

app.use(express.static('public'));

// Search single songs: GET /search?q=song+name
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
      thumbnail: v.thumbnail
    }));
    res.json({ tracks });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Search failed' });
  }
});

// Load YouTube or Spotify playlist: GET /playlist?url=PLAYLIST_URL
app.get('/playlist', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).json({ error: 'Missing playlist URL' });

  try {
    // 1. YouTube Playlist
    if (url.includes('youtube.com') || url.includes('youtu.be')) {
      const listMatch = url.match(/[?&]list=([^&#]+)/);
      if (!listMatch) {
        return res.status(400).json({ error: 'Invalid YouTube playlist link (missing list= ID)' });
      }

      const playlist = await yts({ listId: listMatch[1] });
      const tracks = playlist.videos.map(v => ({
        id: v.videoId,
        title: v.title,
        author: v.author.name,
        duration: v.timestamp,
        thumbnail: v.thumbnail
      }));
      return res.json({ name: playlist.title || 'YouTube Playlist', tracks });
    }

    // 2. Spotify Public Playlist
    if (url.includes('spotify.com/playlist')) {
      const spotifyTracks = await getTracks(url);
      const batch = spotifyTracks.slice(0, 30);

      const matched = await Promise.all(
        batch.map(async (item) => {
          const artist = item.artist || (item.artists && item.artists[0]?.name) || '';
          const query = `${item.name} ${artist} audio`;
          try {
            const searchRes = await yts(query);
            const top = searchRes.videos[0];
            if (!top) return null;
            return {
              id: top.videoId,
              title: item.name,
              author: artist || top.author.name,
              duration: top.timestamp,
              thumbnail: top.thumbnail
            };
          } catch {
            return null;
          }
        })
      );

      return res.json({
        name: 'Spotify Playlist',
        tracks: matched.filter(Boolean)
      });
    }

    res.status(400).json({ error: 'Paste a valid YouTube or Spotify playlist link.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load playlist. Make sure the playlist is Public.' });
  }
});

app.listen(PORT, () => {
  console.log(`Retro CD Player running at http://localhost:${PORT}`);
});
