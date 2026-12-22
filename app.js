const express = require("express");
const logger = require("morgan");
const createError = require("http-errors");
const fs = require("fs");
const path = require("path");
const createAppComposition = require("./lib/appComposition");
const registerAppRoutes = require("./routes/registerAppRoutes");
const createAudioPlaylist = require("./lib/audioPlaylist");

const composition = createAppComposition(__dirname, process.env);
const app = express();
const {
  appVersion,
  firebaseConfig,
  axiosBundlePath,
  bgPathSelector,
  routeDependencies,
} = composition;
app.locals.appVersion = appVersion;
app.locals.snowEnabled = process.env.SNOW === "true";
const publicJsDirectory = path.join(__dirname, "public", "js");
const collectPublicJsFiles = (directory) =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectPublicJsFiles(filePath);
    return entry.isFile() && path.extname(entry.name) === ".js"
      ? [filePath]
      : [];
  });
app.locals.publicJsImportMap = Object.fromEntries(
  collectPublicJsFiles(publicJsDirectory).map((filePath) => {
    const relativePath = path
      .relative(publicJsDirectory, filePath)
      .split(path.sep)
      .map(encodeURIComponent)
      .join("/");
    const assetUrl = `/public/js/${relativePath}`;
    return [
      assetUrl,
      `${assetUrl}?v=${encodeURIComponent(appVersion)}`,
    ];
  }),
);

app.locals.initializeRateLimitStore = composition.initializeRateLimitStore;
app.locals.initializeClassicGame = composition.initializeClassicGame;
app.locals.initializeMonthlyRankings = composition.initializeMonthlyRankings;
app.locals.stopScheduledClassicGeneration =
  composition.stopScheduledClassicGeneration;
app.locals.closeRateLimitRedisStore = composition.closeRateLimitRedisStore;
app.locals.stopMonthlyRankingReset = composition.stopMonthlyRankingReset;

app.set("views", __dirname + "/views");
app.set("view engine", "ejs");

app.set("trust proxy", 3);

app.use(logger("dev"));
app.use(express.json());
app.use((req, res, next) => {
  const ua = req.headers["user-agent"] || "";
  req.device = {
    type: /Mobi|Android|iPhone|iPod|Windows Phone/i.test(ua)
      ? "phone"
      : "desktop",
  };
  next();
});

app.use((_, res, next) => {
  res.setHeader("X-App-Version", appVersion);
  next();
});

app.get("/service-worker.js", (_, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "Content-Type": "application/javascript; charset=utf-8",
  });
  res.sendFile(path.join(__dirname, "service-worker.js"), (error) => {
    if (error) next(error);
  });
});

app.get("/vendor/axios.min.js", (req, res, next) => {
  res.sendFile(axiosBundlePath, { maxAge: "1y", immutable: true }, (err) => {
    if (err) next(err);
  });
});

app.get("/vendor/axios.min.js.map", (req, res, next) => {
  res.sendFile(
    `${axiosBundlePath}.map`,
    { maxAge: "1y", immutable: true },
    (err) => {
      if (err) next(err);
    },
  );
});

const applyAssetCacheHeaders = (res, maxAge) => {
  res.setHeader("Cache-Control", `public, max-age=${maxAge}, must-revalidate`);
};

// JS/CSS/assets cache control policies
app.use(
  "/public/js",
  express.static(__dirname + "/public/js", {
    setHeaders: function (res, _) {
      applyAssetCacheHeaders(res, 60 * 60);
    },
  }),
);
app.use(
  "/public/stylesheets",
  express.static(__dirname + "/public/stylesheets", {
    setHeaders: function (res, _) {
      applyAssetCacheHeaders(res, 60 * 60);
    },
  }),
);
app.use(
  "/public",
  express.static(__dirname + "/public", {
    setHeaders: function (res, filePath) {
      applyAssetCacheHeaders(res, 365 * 24 * 60 * 60);
      if (path.extname(filePath).toLowerCase() === ".opus") {
        res.setHeader("Content-Type", "audio/ogg");
      }
    },
  }),
);

// send firebase configuration to client
app.get("/env/fb", (_, res) => {
  res.status(200);
  res.send(firebaseConfig);
});

const audioPlaylist = createAudioPlaylist(__dirname);
app.get("/audio/playlist", async (_, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await audioPlaylist.load());
  } catch (error) {
    next(error);
  }
});

// classic mode redirected as home page
app.get("/", (_, res) => {
  res.redirect("/classic");
});

registerAppRoutes(app, routeDependencies);

app.all("/*", (req, res, next) => {
  next(createError(404));
});

app.use(function (err, req, res, _) {
  res.locals.message = err.message;
  res.locals.error = err;
  res.status(err.status || 500);
  res.render("error", { bg: bgPathSelector(req.device.type) });
});

module.exports = app;
