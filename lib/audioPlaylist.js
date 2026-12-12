const fs = require("fs");
const path = require("path");

function createAudioPlaylist(rootDirectory) {
  let promise;

  async function load() {
    if (!promise) {
      promise = (async () => {
        const generatedPlaylist = path.join(
          rootDirectory,
          "data",
          "audioPlaylist.json",
        );
        const playlist = JSON.parse(
          await fs.promises.readFile(generatedPlaylist, "utf8"),
        );
        if (!Array.isArray(playlist)) {
          throw new Error("Audio playlist metadata must be an array");
        }
        return playlist;
      })();
    }
    try {
      return await promise;
    } catch (error) {
      promise = undefined;
      throw error;
    }
  }

  return { load };
}

module.exports = createAudioPlaylist;
