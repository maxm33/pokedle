const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const createAudioPlaylist = require("../lib/audioPlaylist");

test("playlist loader serves remote music metadata", async (t) => {
  const rootDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), "pokedle-playlist-"),
  );
  t.after(() => fs.rmSync(rootDirectory, { recursive: true, force: true }));

  const dataDirectory = path.join(rootDirectory, "data");
  fs.mkdirSync(dataDirectory, { recursive: true });

  const playlist = [
    {
      filename: "1-01. Opening.opus",
      title: "Opening",
      album: "Sound Collection",
      loopStart: 0,
      loopEnd: 96,
    },
  ];
  const playlistPath = path.join(dataDirectory, "audioPlaylist.json");
  fs.writeFileSync(playlistPath, JSON.stringify(playlist));

  const audioPlaylist = createAudioPlaylist(rootDirectory);
  assert.deepEqual(await audioPlaylist.load(), playlist);
});

test("current playlist uses valid loop boundaries", async () => {
  const audioPlaylist = createAudioPlaylist(path.join(__dirname, ".."));
  const playlist = await audioPlaylist.load();

  assert.ok(playlist.length > 0);
  for (const track of playlist) {
    assert.ok(Number.isFinite(track.loopStart) && track.loopStart >= 0);
    assert.ok(
      track.loopEnd === null ||
        (Number.isFinite(track.loopEnd) && track.loopStart < track.loopEnd),
    );
  }
});
