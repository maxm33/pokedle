import { auth } from "./auth.js";
import { getPokemonDisplayName } from "./pokemonNames.js";
import { STORAGE_KEYS } from "./storageKeys.js";

const feedback = document.getElementById("sentry-feedback");
const optionsContainer = document.getElementById("sentry-options");
const audio = document.getElementById("sentry-audio");
const feedbackAudio = document.getElementById("sentry-feedback-audio");
const muteButton = document.getElementById("sentry-mute");

let totalScore = 0;
let sessionFailed = 0;
let sentrySessionID = null;
let currentChallenge = null;
let countdownInterval = null;
let nextChallengeTimeout = null;

if (muteButton && audio) {
  // restore state from localStorage
  const stored = localStorage.getItem(STORAGE_KEYS.sentryMuted);
  const shouldMute = stored === "true";
  setAudioMuted(shouldMute);
  if (shouldMute) {
    muteButton.textContent = "🔇";
    muteButton.setAttribute("aria-pressed", "true");
    document.dispatchEvent(new Event("pokedle:sentry-audio-disabled"));
  } else {
    muteButton.textContent = "🔊";
    muteButton.setAttribute("aria-pressed", "false");
  }

  audio.volume = 0.5;
  if (!shouldMute) {
    audio.play().catch(() => {});
  }
  audio.addEventListener("play", () => {
    document.dispatchEvent(
      new CustomEvent("pokedle:exclusive-audio-play", { detail: audio }),
    );
  });
  document.addEventListener("pokedle:exclusive-audio-play", (event) => {
    if (event.detail !== audio) {
      audio.pause();
      setAudioMuted(true);
      muteButton.textContent = "🔇";
      muteButton.setAttribute("aria-pressed", "true");
      localStorage.setItem(STORAGE_KEYS.sentryMuted, "true");
    }
  });
  muteButton.addEventListener("click", () => {
    const muted = !audio.muted;
    setAudioMuted(muted);
    if (!muted) {
      audio.play().catch(() => {});
    }
    muteButton.textContent = muted ? "🔇" : "🔊";
    muteButton.setAttribute("aria-pressed", muted ? "true" : "false");
    localStorage.setItem(STORAGE_KEYS.sentryMuted, muted ? "true" : "false");
  });
}

async function loadChallenge(resetSession = false) {
  try {
    if (nextChallengeTimeout !== null) {
      window.clearTimeout(nextChallengeTimeout);
      nextChallengeTimeout = null;
    }
    if (resetSession) sentrySessionID = null;
    const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
    const url = sentrySessionID
      ? `/sentry/state?sessionID=${encodeURIComponent(sentrySessionID)}`
      : "/sentry/state";
    const res = await axios.get(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    currentChallenge = res.data;
    sentrySessionID = currentChallenge.sessionID;
    totalScore = currentChallenge.totalScore;
    sessionFailed = currentChallenge.failures;
    if (resetSession) {
      totalScore = 0;
      sessionFailed = 0;
    }
    renderChallenge();
    startCountdown(currentChallenge.durationMs);
  } catch (err) {
    console.error(err);
  }
}

function renderChallenge() {
  const scoreEl = document.getElementById("sentry-score-count");
  if (scoreEl) scoreEl.textContent = totalScore;
  if (feedback) feedback.textContent = "Whose foot is this?";
  const footprintElement = document.getElementById("sentry-footprint");
  const overlay = document.getElementById("sentry-overlay");
  if (overlay) {
    overlay.style.display = "none";
    overlay.textContent = "";
  }
  if (currentChallenge.footprintUrl) {
    footprintElement.src = currentChallenge.footprintUrl;
  }
  const failuresEl = document.getElementById("sentry-failures-count");
  if (failuresEl) failuresEl.textContent = `X: ${sessionFailed}/3`;
  optionsContainer.textContent = "";
  currentChallenge.options.forEach((option) => {
    const pokemonDisplayName = getPokemonDisplayName(option);
    const button = document.createElement("button");
    button.className = "sentry-option";
    button.dataset.option = option;
    button.disabled = false;
    button.classList.remove("sentry-correct", "sentry-wrong");
    const optionLeft = document.createElement("div");
    optionLeft.className = "sentry-option-left";
    const name = document.createElement("div");
    name.className = "sentry-name";
    name.textContent = pokemonDisplayName;
    optionLeft.appendChild(name);
    button.appendChild(optionLeft);

    const image = document.createElement("img");
    image.className = "sentry-mini";
    image.src = `/public/images/sprites/${encodeURIComponent(option)}.webp`;
    image.alt = pokemonDisplayName;
    button.appendChild(image);
    button.addEventListener("click", () => submitGuess(option));
    optionsContainer.appendChild(button);
  });
}

function startCountdown(duration) {
  clearInterval(countdownInterval);
  let remaining = duration;
  const timerBar = document.getElementById("sentry-timer-bar");

  if (timerBar) {
    timerBar.style.width = "100%";
    timerBar.style.backgroundColor = "#8cff66";
  }

  countdownInterval = setInterval(() => {
    remaining -= 100;

    if (timerBar) {
      const percentage = Math.max(0, (remaining / duration) * 100);
      timerBar.style.width = `${percentage}%`;

      if (percentage < 25) {
        timerBar.style.backgroundColor = "#ff6666";
      }
    }

    if (remaining <= 0) {
      clearInterval(countdownInterval);
      submitGuess(null);
    }
  }, 100);
}

async function submitGuess(option) {
  if (!currentChallenge || currentChallenge.submitted) return;
  currentChallenge.submitted = true;
  clearInterval(countdownInterval);
  try {
    const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
    const res = await axios.post("/sentry", {
      token: token,
      challengeID: currentChallenge.challengeID,
      selected: option,
    });
    const result = res.data;
    totalScore = result.totalScore;
    sessionFailed = result.failures;

    const scoreEl = document.getElementById("sentry-score-count");
    if (scoreEl) scoreEl.textContent = totalScore;

    const buttons = optionsContainer.querySelectorAll(".sentry-option");
    let selectedBtn = null;
    let correctBtn = null;
    buttons.forEach((b) => {
      if (b.dataset && b.dataset.option === option) selectedBtn = b;
      if (b.dataset && b.dataset.option === result.answer) correctBtn = b;
    });
    if (result.correct) {
      if (selectedBtn) selectedBtn.classList.add("sentry-correct");
      playFeedbackSound("correct");
      if (feedback) feedback.textContent = `Correct! +${result.score} points.`;
      disableOptions();
      nextChallengeTimeout = window.setTimeout(() => loadChallenge(false), 1500);
    } else {
      if (selectedBtn) selectedBtn.classList.add("sentry-wrong");
      if (correctBtn) correctBtn.classList.add("sentry-correct");
      playFeedbackSound("wrong");
      if (feedback) feedback.textContent = "Wrong!";
      handleFailure(result.failures);
    }
  } catch (err) {
    console.error(err);
  }
}

function handleFailure(failures = sessionFailed + 1) {
  sessionFailed = failures;
  const failuresEl = document.getElementById("sentry-failures-count");
  if (failuresEl) failuresEl.textContent = `X: ${sessionFailed}/3`;
  disableOptions();
  if (sessionFailed >= 3) {
    // show overlay centered on the footprint
    const overlay = document.getElementById("sentry-overlay");
    if (overlay) {
      overlay.textContent = "GAME OVER";
      overlay.style.display = "flex";
      overlay.setAttribute("aria-hidden", "false");
    }
  } else {
    nextChallengeTimeout = window.setTimeout(() => loadChallenge(false), 1500);
  }
}

function disableOptions() {
  const buttons = optionsContainer.querySelectorAll("button");
  buttons.forEach((button) => {
    button.disabled = true;
  });
}

function playFeedbackSound(type) {
  if (!feedbackAudio) return;

  feedbackAudio.pause();
  feedbackAudio.currentTime = 0;
  feedbackAudio.src =
    type === "correct"
      ? "/public/audio/correct_footprint_SE.opus"
      : "/public/audio/wrong_footprint_SE.opus";
  feedbackAudio.load();
  feedbackAudio.play().catch(() => {});
}

function setAudioMuted(muted) {
  if (audio) audio.muted = muted;
  if (feedbackAudio) feedbackAudio.muted = muted;
}

loadChallenge(true);
