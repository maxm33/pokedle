const test = require("node:test");
const assert = require("node:assert/strict");
const createRankingService = require("../lib/rankingService");

test("daily ranking refresh updates cached usernames from current profiles", async () => {
  let currentDate = "18-12-2026";
  let username = "Old name";
  let rankingReads = 0;
  let dailyRefresh;
  const periodParts = {
    year: new Date().getUTCFullYear(),
    month: new Date().getUTCMonth() + 1,
  };
  const period = `${periodParts.year}-${String(periodParts.month).padStart(
    2,
    "0",
  )}`;
  const rankingRows = {
    classic: [{ id: "player-1", username, score: 42 }],
    sentry: [{ id: "player-1", username, score: 42 }],
  };
  const firestore = {
    collection(name) {
      if (name === "rankingPeriods") {
        return { doc: () => ({ periodRef: true }) };
      }
      if (name === "users") {
        return {
          doc() {
            return {
              async get() {
                return { data: () => ({ username }) };
              },
            };
          },
        };
      }
      return {
        doc() {
          return {
            collection(mode) {
              const query = {
                orderBy() {
                  return query;
                },
                limit() {
                  return query;
                },
                async get() {
                  rankingReads++;
                  return {
                    docs: rankingRows[mode].map((row) => ({
                      id: row.id,
                      data: () => ({ ...row }),
                      ref: {
                        update: async (updates) => Object.assign(row, updates),
                      },
                    })),
                  };
                },
              };
              return query;
            },
          };
        },
      };
    },
    async runTransaction(callback) {
      return callback({
        get: async () => ({
          data: () => ({ period }),
        }),
        set() {},
      });
    },
  };
  const rankingService = createRankingService({
    firestore,
    classicGetDateTimeParts: (date) => ({
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
    }),
    classicGetCurrentDate: () => currentDate,
    setIntervalFn(callback) {
      dailyRefresh = callback;
      return 1;
    },
  });

  await rankingService.initializeMonthlyRankings();
  const beforeRename = await rankingService.getMonthlyRanking(
    period,
    "sentry",
  );
  username = "New name";
  const beforeDailyRefresh = await rankingService.getMonthlyRanking(
    period,
    "sentry",
  );
  assert.equal(beforeRename[0].username, "Old name");
  assert.equal(beforeDailyRefresh[0].username, "Old name");
  assert.equal(rankingReads, 3);

  currentDate = "19-12-2026";
  await dailyRefresh();

  const afterDailyRefresh = await rankingService.getMonthlyRanking(
    period,
    "sentry",
  );
  assert.equal(afterDailyRefresh[0].username, "New name");
  assert.equal(rankingRows.classic[0].username, "New name");
  assert.equal(rankingReads, 6);
});
