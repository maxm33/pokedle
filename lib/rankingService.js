const { addSafePokedollars } = require("./shopCatalog");
const { createRequestCache } = require("./requestCache");
const {
  monthlyRankingRewards,
  formatRankingPlace,
  describeRankingRewards,
} = require("./rankingRewards");

function createRankingService({
  firestore,
  rankingNotificationCollection,
  classicGetDateTimeParts,
  classicGetCurrentDate,
  getOwnedBoostInventory,
  getMasterBallBoostProfileUpdates,
  randomUUID,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
}) {
  const rankingCacheTtlMs = 24 * 60 * 60 * 1000;
  const monthlyRankingCaches = new Map();
  const monthlyRankingCacheTtlMs = 12 * 60 * 60 * 1000;
  const allTimeCaches = {
    classic: createRequestCache(rankingCacheTtlMs),
    sentry: createRequestCache(rankingCacheTtlMs),
  };
  function getRankingPeriod(date = new Date()) {
    const { year, month } = classicGetDateTimeParts(date);
    return `${year}-${String(month).padStart(2, "0")}`;
  }

  function getMonthlyRankingCollection(period, mode) {
    return firestore.collection("monthlyRankings").doc(period).collection(mode);
  }

  async function getCachedRanking(mode, mapUser) {
    const cache = allTimeCaches[mode];
    if (!cache) throw new Error(`Unknown ranking mode: ${mode}`);
    const orderField = mode === "classic" ? "classicWins" : "sentryBestScore";
    return cache.get(async () => {
      const queryResult = await firestore
        .collection("users")
        .orderBy(orderField, "desc")
        .limit(10)
        .get();
      return queryResult.docs.map(mapUser);
    });
  }

  function invalidateRankingCache(mode, period) {
    const cache = allTimeCaches[mode];
    if (cache) cache.invalidate();
    if (period) {
      monthlyRankingCaches.get(`${period}:${mode}`)?.invalidate();
    } else {
      for (const [key, monthlyCache] of monthlyRankingCaches) {
        if (key.endsWith(`:${mode}`)) monthlyCache.invalidate();
      }
    }
  }

  async function ensureMonthlyRankingPeriod() {
    const period = getRankingPeriod();
    const periodRef = firestore.collection("rankingPeriods").doc("current");

    let periodChanged = false;
    await firestore.runTransaction(async (transaction) => {
      const periodDoc = await transaction.get(periodRef);
      const previousPeriod = periodDoc.data()?.period;
      if (previousPeriod === period) return;
      periodChanged = true;

      if (previousPeriod) {
        const previousRankings = await Promise.all(
          ["classic", "sentry"].map((mode) =>
            transaction.get(
              getMonthlyRankingCollection(previousPeriod, mode)
                .orderBy("score", "desc")
                .limit(5),
            ),
          ),
        );
        const awards = previousRankings.flatMap((ranking, modeIndex) =>
          ranking.docs.map((player, index) => ({
            userId: player.id,
            mode: modeIndex === 0 ? "classic" : "sentry",
            place: index + 1,
          })),
        );
        const profileRefs = new Map(
          awards.map((award) => [
            award.userId,
            firestore.collection("users").doc(award.userId),
          ]),
        );
        const profiles = await Promise.all(
          [...profileRefs.values()].map((profileRef) =>
            transaction.get(profileRef),
          ),
        );
        const profilesById = new Map(
          profiles.map((profile) => [profile.id, profile]),
        );
        const rewardsByUser = new Map();

        awards.forEach((award) => {
          const profile = profilesById.get(award.userId);
          if (!profile?.exists) return;

          const reward = monthlyRankingRewards[award.place];
          let total = rewardsByUser.get(award.userId);
          if (!total) {
            total = {
              profile,
              pokedollars: 0,
              doubleEarningsBoosts: 0,
              masterBallBoosts: 0,
            };
            rewardsByUser.set(award.userId, total);
          }
          total.pokedollars += reward.pokedollars;
          total.doubleEarningsBoosts += reward.doubleEarningsBoosts;
          total.masterBallBoosts += reward.masterBallBoosts;
        });

        const awardedNotifications = awards.filter(
          (award) => profilesById.get(award.userId)?.exists,
        );
        for (const reward of rewardsByUser.values()) {
          const user = reward.profile.data();
          const ownedBoosts = getOwnedBoostInventory(user);
          ownedBoosts["boost-master-ball"] += reward.masterBallBoosts;
          ownedBoosts["boost-double-earnings"] += reward.doubleEarningsBoosts;
          const updatedBalance = addSafePokedollars(user, reward.pokedollars);
          if (updatedBalance === null)
            throw new Error("Pokédollar balance limit reached");
          transaction.update(reward.profile.ref, {
            pokedollars: updatedBalance,
            ownedBoosts,
            ...getMasterBallBoostProfileUpdates(user.activeMasterBallBoost),
          });
        }

        awardedNotifications.forEach((award) => {
          const reward = monthlyRankingRewards[award.place];
          const boostDescription = describeRankingRewards(reward);
          const rewardMessage = `Here is your reward: ${new Intl.NumberFormat("en-US").format(reward.pokedollars)} ₽${
            boostDescription ? ` and ${boostDescription}` : ""
          }`;
          const notificationRef = firestore
            .collection("users")
            .doc(award.userId)
            .collection(rankingNotificationCollection)
            .doc(randomUUID());
          transaction.set(notificationRef, {
            type: "monthly-award",
            mode: award.mode,
            place: award.place,
            message: `Hey!\nYou ranked ${formatRankingPlace(award.place)} in ${award.mode === "classic" ? "Classic" : "Sentry Duty"}!\n${rewardMessage}.`,
            createdAt: new Date(),
          });
        });
      }

      transaction.set(periodRef, { period });
    });
    if (periodChanged) monthlyRankingCaches.clear();
  }

  async function refreshMonthlyRankingUsernames() {
    const period = getRankingPeriod();
    await Promise.all(
      ["classic", "sentry"].map(async (mode) => {
        const snapshot = await getMonthlyRankingCollection(period, mode)
          .orderBy("score", "desc")
          .limit(10)
          .get();
        const changed = await Promise.all(
          snapshot.docs.map(async (player) => {
            const profile = await firestore
              .collection("users")
              .doc(player.id)
              .get();
            const username = profile.data()?.username;
            if (!username || username === player.data().username) return false;
            await player.ref.update({ username });
            return true;
          }),
        );
        if (changed.some(Boolean))
          monthlyRankingCaches.get(`${period}:${mode}`)?.invalidate();
      }),
    );
  }

  let monthlyRankingResetInterval = null;
  let lastUsernameRefreshDate = null;

  function scheduleMonthlyRankingReset() {
    if (monthlyRankingResetInterval !== null)
      return monthlyRankingResetInterval;
    monthlyRankingResetInterval = setIntervalFn(
      () => {
        return (async () => {
          await ensureMonthlyRankingPeriod();
          const currentDate = classicGetCurrentDate();
          if (currentDate === lastUsernameRefreshDate) return;
          await refreshMonthlyRankingUsernames();
          lastUsernameRefreshDate = currentDate;
        })().catch((err) => {
          console.error("Failed to refresh monthly rankings:", err);
        });
      },
      5 * 60 * 1000,
    );
    return monthlyRankingResetInterval;
  }

  function stopMonthlyRankingReset() {
    if (monthlyRankingResetInterval === null) return;
    clearIntervalFn(monthlyRankingResetInterval);
    monthlyRankingResetInterval = null;
  }

  async function getMonthlyRanking(period, mode) {
    const key = `${period}:${mode}`;
    let cache = monthlyRankingCaches.get(key);
    if (!cache) {
      cache = createRequestCache(monthlyRankingCacheTtlMs);
      monthlyRankingCaches.set(key, cache);
    }
    return cache.get(async () => {
      const snapshot = await getMonthlyRankingCollection(period, mode)
        .orderBy("score", "desc")
        .limit(10)
        .get();
      const currentDate = mode === "classic" ? classicGetCurrentDate() : null;
      return snapshot.docs.map((player) => {
        const playerData = player.data();
        return {
          id: player.id,
          username: playerData.username,
          score: playerData.score,
          streak: Number.isInteger(playerData.streak) ? playerData.streak : 0,
          pointsToday:
            mode === "classic" &&
            playerData.pointsDate === currentDate &&
            Number.isSafeInteger(playerData.pointsToday) &&
            playerData.pointsToday > 0
              ? playerData.pointsToday
              : 0,
        };
      });
    });
  }

  async function initializeMonthlyRankings() {
    await ensureMonthlyRankingPeriod();
    await refreshMonthlyRankingUsernames();
    lastUsernameRefreshDate = classicGetCurrentDate();
    return scheduleMonthlyRankingReset();
  }

  return {
    ensureMonthlyRankingPeriod,
    getCachedRanking,
    getMonthlyRanking,
    getMonthlyRankingCollection,
    getRankingPeriod,
    initializeMonthlyRankings,
    invalidateRankingCache,
    stopMonthlyRankingReset,
  };
}

module.exports = createRankingService;
