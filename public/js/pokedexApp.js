import { pokemons } from "./pokemons.js";
import { STORAGE_KEYS } from "./storageKeys.js";
import { auth } from "./auth.js";
import { getPokemonDisplayName, getPokemonSlug } from "./pokemonNames.js";
import {
  filterAndSortPokedexRecords,
  getPokemonGeneration,
  parseHistoryDate,
} from "./pokedexData.js";

const normalizeName = (name) =>
  name.toLowerCase().replace(/[^a-z0-9]/g, "");

function getPokemonAnimationUrl(name, shiny = false) {
  return `/public/images/animations/${encodeURIComponent(
    `${name.toLowerCase()}${shiny ? "_shiny" : ""}`,
  )}.gif`;
}

function showDescriptionError(error) {
  console.error(error);
  document.getElementById("dex-error").textContent =
    "Pokédex descriptions could not be loaded. Please try again later.";
  document.getElementById("dex-error").hidden = false;
  document.getElementById("dex-pokemon-link").textContent =
    "Pokédex unavailable";
}

async function revealTodaysPokemon(history) {
  const secretIndex = history.findIndex(
    (entry) => entry.pokemon === "SECRET_TODAY",
  );
  if (secretIndex === -1) return;

  await auth.authStateReady();
  try {
    const guestId = localStorage
      .getItem(STORAGE_KEYS.classicUserId)
      ?.replace(/^["']|["']$/g, "");
    const token = auth.currentUser
      ? await auth.currentUser.getIdToken()
      : null;
    const response = await axios.get("/classic/today", {
      params: { guestId },
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    history[secretIndex].pokemon = response.data.pokemon;
  } catch {
    history.splice(secretIndex, 1);
  }
}

async function initializePokedex() {
  const history = window.pokedexHistory ? [...window.pokedexHistory] : [];
  await revealTodaysPokemon(history);

  let rawDescriptions;
  try {
    const response = await fetch("/public/data/pokedexDescriptions.json");
    if (!response.ok)
      throw new Error(`Unable to load Pokédex descriptions: ${response.status}`);
    rawDescriptions = await response.json();
  } catch (error) {
    showDescriptionError(error);
    return;
  }

  const descriptions = new Map(
    Object.entries(rawDescriptions).map(([name, description]) => [
      normalizeName(name),
      description,
    ]),
  );
  const missingDescriptions = pokemons.filter(
    (name) => !descriptions.has(normalizeName(name)),
  );
  if (missingDescriptions.length > 0) {
    showDescriptionError(
      new Error(
        `Missing Pokédex descriptions for: ${missingDescriptions.join(", ")}`,
      ),
    );
    return;
  }

  const historyByPokemon = new Map(
    history.map((entry) => [entry.pokemon, entry]),
  );
  const historyDateByPokemon = new Map();
  let latestDate = null;
  history.forEach((entry) => {
    const date = parseHistoryDate(entry.date);
    historyDateByPokemon.set(entry.pokemon, date);
    if (date !== null && (latestDate === null || date > latestDate))
      latestDate = date;
  });
  const discoveredPokemon = new Set(historyByPokemon.keys());
  const records = pokemons.map((name, index) => ({
    id: index + 1,
    name,
    displayName: getPokemonDisplayName(name),
    history: historyByPokemon.get(name),
    historyDate: historyDateByPokemon.get(name) ?? null,
  }));
  let visibleRecords = [];
  let currentIndex = -1;
  let showShiny = false;
  let shinyRevealTimeout = null;
  const visibleRecordsCache = new Map();

  const elements = {
    generation: document.getElementById("dex-generation"),
    description: document.getElementById("dex-description"),
    descriptionText: document.getElementById("dex-description-text"),
    status: document.getElementById("dex-status"),
    guesses: document.getElementById("dex-guesses"),
    date: document.getElementById("dex-date"),
    discovered: document.getElementById("dex-discovered"),
    screen: document.querySelector(".dex-main-screen"),
    sprite: document.getElementById("dex-sprite"),
    new: document.getElementById("dex-new"),
    position: document.getElementById("dex-entry-position"),
    previous: document.getElementById("dex-previous"),
    next: document.getElementById("dex-next"),
    shinyToggle: document.getElementById("dex-shiny-toggle"),
    baseSpriteToggle: document.getElementById("dex-base-toggle"),
    shinySpriteToggle: document.getElementById("dex-shiny-toggle-button"),
    hideUndiscovered: document.getElementById("hide-undiscovered"),
    sortLatest: document.getElementById("sort-latest"),
    shinyOnly: document.getElementById("shiny-only"),
  };

  document.getElementById("dex-profile-link").href =
    window.location.pathname.replace(/\/pokedex\/?$/, "/profile");

  function getVisibleRecords() {
    const filterKey = [
      elements.hideUndiscovered.checked ? "hidden" : "all",
      elements.shinyOnly.checked ? "shiny" : "any",
      elements.sortLatest.checked ? "latest" : "number",
    ].join("|");
    if (visibleRecordsCache.has(filterKey))
      return visibleRecordsCache.get(filterKey);

    const filtered = filterAndSortPokedexRecords(
      records,
      discoveredPokemon,
      {
        hideUndiscovered: elements.hideUndiscovered.checked,
        shinyOnly: elements.shinyOnly.checked,
        sortLatest: elements.sortLatest.checked,
      },
    );
    visibleRecordsCache.set(filterKey, filtered);
    return filtered;
  }

  function fitDescription() {
    const description = elements.description;
    const text = elements.descriptionText;
    text.style.removeProperty("font-size");
    const baseFontSize = Number.parseFloat(getComputedStyle(text).fontSize);
    const minimumFontSize = baseFontSize * 0.6;
    let fontSize = baseFontSize;

    while (
      description.scrollHeight > description.clientHeight &&
      fontSize > minimumFontSize
    ) {
      fontSize = Math.max(minimumFontSize, fontSize - 1);
      text.style.fontSize = `${fontSize}px`;
    }
  }

  function clearShinyReveal() {
    if (shinyRevealTimeout !== null) {
      window.clearTimeout(shinyRevealTimeout);
      shinyRevealTimeout = null;
    }

    elements.screen.classList.remove("dex-shiny-reveal");
    elements.sprite.classList.remove("dex-sprite-reveal");
    elements.screen
      .querySelectorAll(".dex-shiny-particle")
      .forEach((particle) => particle.remove());
  }

  function showShinyReveal() {
    clearShinyReveal();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    elements.screen.classList.add("dex-shiny-reveal");
    elements.sprite.classList.add("dex-sprite-reveal");
    const colors = ["#fff0a0", "#ffe05b", "#fff", "#d99cff"];
    for (let index = 0; index < 9; index += 1) {
      const particle = document.createElement("span");
      const angle = (Math.PI * 2 * index) / 9;
      const distance = 55 + (index % 3) * 15;
      particle.className = "dex-shiny-particle";
      particle.textContent = index % 3 === 0 ? "✦" : "✧";
      particle.style.setProperty(
        "--spark-x",
        `${Math.cos(angle) * distance}px`,
      );
      particle.style.setProperty(
        "--spark-y",
        `${Math.sin(angle) * distance}px`,
      );
      particle.style.setProperty(
        "--spark-color",
        colors[index % colors.length],
      );
      particle.style.setProperty("--spark-delay", `${(index % 3) * 35}ms`);
      elements.screen.append(particle);
    }

    shinyRevealTimeout = window.setTimeout(clearShinyReveal, 1100);
  }

  function updateShinyToggle(hasShiny, animateShiny = false) {
    const shinySelected = hasShiny && showShiny;
    elements.shinyToggle.hidden = !hasShiny;
    elements.baseSpriteToggle.setAttribute(
      "aria-pressed",
      String(!shinySelected),
    );
    elements.shinySpriteToggle.setAttribute(
      "aria-pressed",
      String(shinySelected),
    );
    elements.screen.classList.toggle("dex-shiny-theme", shinySelected);

    if (shinySelected && animateShiny) {
      showShinyReveal();
    } else if (!shinySelected) {
      clearShinyReveal();
    }
  }

  function setSpriteVariant(shiny) {
    const record = visibleRecords[currentIndex];
    if (!record?.history?.shiny || showShiny === shiny) {
      return;
    }

    const wasShiny = showShiny;
    showShiny = shiny;
    elements.sprite.src = getPokemonAnimationUrl(record.name, showShiny);
    elements.sprite.alt =
      `${record.displayName}${showShiny ? " (Shiny)" : ""}`;
    updateShinyToggle(true, !wasShiny && showShiny);
  }

  function renderRecord() {
    const record = visibleRecords[currentIndex];
    const hasRecord = record !== undefined;
    elements.previous.disabled = !hasRecord || currentIndex === 0;
    elements.next.disabled =
      !hasRecord || currentIndex === visibleRecords.length - 1;

    if (!hasRecord) {
      showShiny = false;
      document.getElementById("dex-pokemon-number").textContent = "";
      const pokemonLink = document.getElementById("dex-pokemon-link");
      pokemonLink.removeAttribute("href");
      pokemonLink.classList.remove("dex-unknown-text");
      pokemonLink.textContent = "No Pokémon match these filters";
      elements.generation.textContent = "";
      elements.descriptionText.textContent = "";
      elements.descriptionText.classList.remove("dex-unknown-text");
      elements.status.textContent = "No matching entries";
      elements.guesses.textContent = "—";
      elements.date.textContent = "—";
      elements.sprite.src = "/public/images/sprites/unknown.webp";
      elements.sprite.alt = "";
      elements.new.hidden = true;
      elements.position.textContent = "0 / 0";
      updateShinyToggle(false);
      return;
    }

    const entry = record.history;
    const shiny = entry?.shiny === true;
    const date = record.historyDate;
    const wasShiny = showShiny;
    showShiny = elements.shinyOnly.checked && shiny;
    const pokemonLink = document.getElementById("dex-pokemon-link");
    document.getElementById("dex-pokemon-number").textContent =
      `#${String(record.id).padStart(3, "0")}`;
    pokemonLink.classList.toggle("dex-unknown-text", !entry);
    elements.descriptionText.classList.toggle("dex-unknown-text", !entry);
    pokemonLink.textContent = entry
      ? record.displayName
      : record.displayName.toLowerCase();
    if (entry) {
      pokemonLink.href = `https://www.pokemon.com/it/pokedex/${getPokemonSlug(record.name)}`;
    } else {
      pokemonLink.removeAttribute("href");
    }
    elements.generation.textContent = getPokemonGeneration(record.id);
    const description = descriptions.get(normalizeName(record.name));
    elements.descriptionText.textContent = entry
      ? description
      : description.toLowerCase();
    fitDescription();
    elements.status.textContent = entry ? "Discovered" : "Not discovered";
    elements.guesses.textContent = entry ? String(entry.timesGuessed) : "—";
    elements.date.textContent = entry?.date || "—";
    elements.discovered.textContent = `${history.length}/${records.length}`;
    elements.sprite.src = entry
      ? getPokemonAnimationUrl(record.name, showShiny)
      : "/public/images/sprites/unknown.webp";
    elements.sprite.alt = entry
      ? `${record.displayName}${showShiny ? " (Shiny)" : ""}`
      : "Undiscovered Pokémon";
    elements.new.hidden =
      !(entry?.timesGuessed === 1 && latestDate !== null && date === latestDate);
    elements.position.textContent =
      `${currentIndex + 1} / ${visibleRecords.length}`;
    updateShinyToggle(shiny, !wasShiny && showShiny);
  }

  function updateVisibleRecords(resetToFirst = false) {
    const currentRecord = visibleRecords[currentIndex];
    visibleRecords = getVisibleRecords();
    if (resetToFirst || visibleRecords.length === 0) {
      currentIndex = visibleRecords.length > 0 ? 0 : -1;
    } else if (currentRecord) {
      const preservedIndex = visibleRecords.findIndex(
        (record) => record.name === currentRecord.name,
      );
      currentIndex = preservedIndex >= 0 ? preservedIndex : 0;
    } else {
      currentIndex = 0;
    }
    renderRecord();
  }

  function navigate(direction) {
    const nextIndex = currentIndex + direction;
    if (nextIndex < 0 || nextIndex >= visibleRecords.length) return;
    currentIndex = nextIndex;
    renderRecord();
  }

  elements.previous.addEventListener("click", () => navigate(-1));
  elements.next.addEventListener("click", () => navigate(1));
  window.addEventListener("resize", fitDescription);
  elements.baseSpriteToggle.addEventListener("click", () =>
    setSpriteVariant(false),
  );
  elements.shinySpriteToggle.addEventListener("click", () =>
    setSpriteVariant(true),
  );
  for (const filter of [
    elements.hideUndiscovered,
    elements.sortLatest,
    elements.shinyOnly,
  ]) {
    filter.addEventListener("change", () => updateVisibleRecords(true));
  }
  document.addEventListener("keydown", (event) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLButtonElement ||
      event.target instanceof HTMLAnchorElement
    )
      return;
    if (event.key === "ArrowLeft") navigate(-1);
    if (event.key === "ArrowRight") navigate(1);
  });

  updateVisibleRecords();
  const dexDevice = document.getElementById("dex-device");
  dexDevice.style.visibility = "visible";
  dexDevice.classList.add("fadeIn");
}

initializePokedex();
