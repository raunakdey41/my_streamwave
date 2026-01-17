// Core configuration for Jamendo integration and discovery defaults
const JAMENDO_BASE_URL = "https://api.jamendo.com/v3.0/tracks";
const JAMENDO_CLIENT_ID = "da69b01d";
const DEFAULT_LIMIT = 30;
const DEFAULT_ORDER = "popularity_week";
const DEFAULT_TAG = "chillout";

// Cached DOM lookups for layout and lists
const searchInput = document.getElementById("searchInput");
const searchButton = document.getElementById("searchButton");
const presetFilters = document.getElementById("presetFilters");
const trackListEl = document.getElementById("trackList");
const trackCountEl = document.getElementById("trackCount");
const emptyStateEl = document.getElementById("emptyState");
const statusBarEl = document.getElementById("statusBar");

const coverContainerEl = document.getElementById("coverContainer");
const coverImageEl = document.getElementById("coverImage");
const trackTitleEl = document.getElementById("trackTitle");
const trackArtistEl = document.getElementById("trackArtist");
const trackDurationEl = document.getElementById("trackDuration");
const currentTimeEl = document.getElementById("currentTime");
const remainingTimeEl = document.getElementById("remainingTime");
const seekBarEl = document.getElementById("seekBar");
const volumeSliderEl = document.getElementById("volumeSlider");

const prevButton = document.getElementById("prevButton");
const playPauseButton = document.getElementById("playPauseButton");
const nextButton = document.getElementById("nextButton");
const autoplayToggle = document.getElementById("autoplayToggle");
const loopToggle = document.getElementById("loopToggle");

const audioEl = document.getElementById("audioElement");
// Central in-memory player state (no framework, single source of truth)
let state = {
  tracks: [],
  currentIndex: -1,
  isPlaying: false,
  isSeeking: false,
  lastRenderTime: 0,
  rafId: null,
  errorCounts: Object.create(null),
   autoplayNext: true,
   loopCurrent: false,
};

// Lightweight status messaging with semantic class flags
function setStatus(message, type = "neutral") {
  statusBarEl.textContent = message;
  statusBarEl.className = "status-bar";
  if (type === "loading") {
    statusBarEl.classList.add("status-loading");
  } else if (type === "error") {
    statusBarEl.classList.add("status-error");
  } else if (type === "success") {
    statusBarEl.classList.add("status-success");
  }
}

// Small utility to keep timestamp formatting consistent
function formatSeconds(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "00:00";
  }
  const rounded = Math.floor(totalSeconds);
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

// Build Jamendo query in a single place so it is easy to tune
function buildQueryParams({ search, tag } = {}) {
  const params = new URLSearchParams();
  params.set("client_id", JAMENDO_CLIENT_ID);
  params.set("format", "json");
  params.set("limit", String(DEFAULT_LIMIT));
  params.set("order", DEFAULT_ORDER);
  params.set("audioformat", "mp31");
  params.set("include", "musicinfo+stats");
  params.set("groupby", "artist_id");
  params.set("streaming", "true");

  if (search && search.trim().length >= 2) {
    params.set("search", search.trim());
  } else if (tag) {
    params.set("fuzzytags", tag);
  } else {
    params.set("fuzzytags", DEFAULT_TAG);
  }

  return params;
}

// Fetch and normalize tracks from Jamendo with timeout and error handling
async function fetchTracks({ search, tag } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    setStatus("Loading tracks from Jamendo…", "loading");
    const params = buildQueryParams({ search, tag });
    const url = `${JAMENDO_BASE_URL}/?${params.toString()}`;

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`Jamendo returned ${response.status}`);
    }

    const data = await response.json();
    if (!data || !Array.isArray(data.results)) {
      throw new Error("Unexpected response format");
    }

    const results = data.results.filter(
      (track) =>
        typeof track.audio === "string" &&
        track.audio.length > 0 &&
        typeof track.name === "string" &&
        typeof track.artist_name === "string"
    );

    state.tracks = results;
    trackCountEl.textContent = String(results.length);

    renderTrackList();

    if (results.length === 0) {
      emptyStateEl.style.display = "block";
      setStatus("No results. Try a different search or mood.", "success");
      return;
    }

    emptyStateEl.style.display = "none";
    setStatus(`Loaded ${results.length} tracks from Jamendo.`, "success");

    if (state.currentIndex === -1) {
      changeTrackIndex(0, { autoplay: false });
    } else {
      updateActiveRow();
    }
  } catch (error) {
    if (error.name === "AbortError") {
      setStatus("Request timed out. Check your connection and try again.", "error");
    } else {
      setStatus("Could not load tracks. Please retry in a moment.", "error");
      console.error(error);
    }
    state.tracks = [];
    trackCountEl.textContent = "0";
    renderTrackList();
    emptyStateEl.style.display = "block";
  } finally {
    clearTimeout(timeout);
  }
}

// Efficiently (re)render the list using a single document fragment
function renderTrackList() {
  const fragment = document.createDocumentFragment();
  trackListEl.textContent = "";

  state.tracks.forEach((track, index) => {
    const li = document.createElement("li");
    li.className = "track-row";
    li.dataset.index = String(index);

    const indexSpan = document.createElement("span");
    indexSpan.className = "track-index";
    indexSpan.textContent = String(index + 1).padStart(2, "0");

    const main = document.createElement("div");
    main.className = "track-main";

    const nameSpan = document.createElement("span");
    nameSpan.className = "track-name";
    nameSpan.textContent = track.name;

    const artistSpan = document.createElement("span");
    artistSpan.className = "track-artist";
    artistSpan.textContent = track.artist_name;

    main.appendChild(nameSpan);
    main.appendChild(artistSpan);

    const extra = document.createElement("div");
    extra.className = "track-extra";

    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = track.musicinfo?.tags?.genre?.[0] ?? "Independent";

    extra.appendChild(badge);

    const durationSpan = document.createElement("span");
    durationSpan.className = "track-duration-cell";
    durationSpan.textContent = formatSeconds(Number(track.duration));

    li.appendChild(indexSpan);
    li.appendChild(main);
    li.appendChild(extra);
    li.appendChild(durationSpan);

    if (index === state.currentIndex) {
      li.classList.add("track-row-active");
    }

    fragment.appendChild(li);
  });

  trackListEl.appendChild(fragment);
}

// Keep visual selection in sync with player state
function updateActiveRow() {
  const rows = trackListEl.querySelectorAll(".track-row");
  rows.forEach((row) => {
    const idx = Number(row.dataset.index);
    if (idx === state.currentIndex) {
      row.classList.add("track-row-active");
    } else {
      row.classList.remove("track-row-active");
    }
  });
}

// Change current track, refresh metadata and optionally auto-play
function changeTrackIndex(newIndex, { autoplay } = { autoplay: false }) {
  if (!Array.isArray(state.tracks) || state.tracks.length === 0) {
    return;
  }
  const clampedIndex = Math.max(0, Math.min(newIndex, state.tracks.length - 1));
  state.currentIndex = clampedIndex;
  const track = state.tracks[clampedIndex];

  audioEl.src = track.audio;
  audioEl.currentTime = 0;

  trackTitleEl.textContent = track.name;
  trackArtistEl.textContent = track.artist_name;
  trackDurationEl.textContent = formatSeconds(Number(track.duration));

  const imageUrl = track.album_image || track.image || "";
  if (imageUrl) {
    coverImageEl.src = imageUrl;
    coverImageEl.alt = `${track.name} cover art`;
    coverContainerEl.classList.add("cover-has-image");
  } else {
    coverImageEl.removeAttribute("src");
    coverImageEl.alt = "";
    coverContainerEl.classList.remove("cover-has-image");
  }

  seekBarEl.value = "0";
  currentTimeEl.textContent = "00:00";
  remainingTimeEl.textContent = "-00:00";

  updateActiveRow();

  if (autoplay) {
    playAudio();
  }
}

// Safe play helper (guards autoplay rejections on some browsers)
function playAudio() {
  if (!audioEl.src) return;
  const playPromise = audioEl.play();
  if (playPromise && typeof playPromise.then === "function") {
    playPromise.catch((error) => {
      console.warn("Playback could not start automatically:", error);
    });
  }
  state.isPlaying = true;
  playPauseButton.textContent = "❚❚";
  scheduleTimeUpdate();
}

// Pause and stop time-based UI updates
function pauseAudio() {
  audioEl.pause();
  state.isPlaying = false;
  playPauseButton.textContent = "▶";
  cancelTimeUpdate();
}

// Use requestAnimationFrame to batch UI work with the browser's paint cycle
function scheduleTimeUpdate() {
  if (state.rafId !== null) return;
  const frame = (timestamp) => {
    if (!state.isPlaying || audioEl.readyState < 1) {
      state.rafId = null;
      return;
    }

    if (timestamp - state.lastRenderTime >= 200) {
      state.lastRenderTime = timestamp;
      updateTimeUI();
    }
    state.rafId = requestAnimationFrame(frame);
  };
  state.rafId = requestAnimationFrame(frame);
}

// Cancel any pending animation frame to avoid leaks when pausing/navigating
function cancelTimeUpdate() {
  if (state.rafId !== null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
}

// Update seek bar and time stamps while respecting active user scrubbing
function updateTimeUI() {
  if (state.isSeeking) return;
  const { currentTime, duration } = audioEl;
  if (!Number.isFinite(duration) || duration <= 0) {
    seekBarEl.value = "0";
    currentTimeEl.textContent = "00:00";
    remainingTimeEl.textContent = "-00:00";
    return;
  }
  const progress = (currentTime / duration) * 100;
  seekBarEl.value = String(progress);
  currentTimeEl.textContent = formatSeconds(currentTime);
  remainingTimeEl.textContent = `-${formatSeconds(duration - currentTime)}`;
}

// Central handler for clicks on any track row (event delegation)
function handleTrackRowClick(target) {
  const row = target.closest(".track-row");
  if (!row || !trackListEl.contains(row)) return;
  const index = Number(row.dataset.index);
  if (!Number.isInteger(index)) return;

  const isSameTrack = index === state.currentIndex;
  if (isSameTrack) {
    if (state.isPlaying) {
      pauseAudio();
    } else {
      playAudio();
    }
  } else {
    changeTrackIndex(index, { autoplay: true });
  }
}

function handleSearch() {
  const query = searchInput.value.trim();
  fetchTracks({ search: query || undefined });
}

searchButton.addEventListener("click", () => {
  handleSearch();
});

// Allow quick search with Enter for keyboard users
searchInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    handleSearch();
  }
});

// Predefined mood filters using Jamendo fuzzy tags
presetFilters.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-tag]");
  if (!button) return;

  const tag = button.dataset.tag;
  searchInput.value = "";

  const buttons = presetFilters.querySelectorAll("button[data-tag]");
  buttons.forEach((btn) => {
    if (btn === button) {
      btn.classList.add("pill-active");
    } else {
      btn.classList.remove("pill-active");
    }
  });

  fetchTracks({ tag });
});

// Single click listener for the whole track list
trackListEl.addEventListener("click", (event) => {
  handleTrackRowClick(event.target);
});

playPauseButton.addEventListener("click", () => {
  if (!audioEl.src) {
    if (state.tracks.length > 0) {
      changeTrackIndex(0, { autoplay: true });
    }
    return;
  }
  if (state.isPlaying) {
    pauseAudio();
  } else {
    playAudio();
  }
});

// Circular previous/next navigation
prevButton.addEventListener("click", () => {
  if (state.tracks.length === 0) return;
  const nextIndex =
    state.currentIndex <= 0 ? state.tracks.length - 1 : state.currentIndex - 1;
  changeTrackIndex(nextIndex, { autoplay: true });
});

nextButton.addEventListener("click", () => {
  if (state.tracks.length === 0) return;
  const nextIndex =
    state.currentIndex >= state.tracks.length - 1 ? 0 : state.currentIndex + 1;
  changeTrackIndex(nextIndex, { autoplay: true });
});

if (autoplayToggle) {
  autoplayToggle.addEventListener("click", () => {
    state.autoplayNext = !state.autoplayNext;
    autoplayToggle.classList.toggle("is-active", state.autoplayNext);
    if (state.autoplayNext && loopToggle) {
      state.loopCurrent = false;
      loopToggle.classList.remove("is-active");
    }
  });
  autoplayToggle.classList.add("is-active");
}

if (loopToggle) {
  loopToggle.addEventListener("click", () => {
    state.loopCurrent = !state.loopCurrent;
    loopToggle.classList.toggle("is-active", state.loopCurrent);
    if (state.loopCurrent && autoplayToggle) {
      state.autoplayNext = false;
      autoplayToggle.classList.remove("is-active");
    }
  });
}

// Manage user scrubbing with a small lock to avoid competing updates
seekBarEl.addEventListener("pointerdown", () => {
  state.isSeeking = true;
});

seekBarEl.addEventListener("pointerup", () => {
  if (!audioEl.duration || !Number.isFinite(audioEl.duration)) {
    state.isSeeking = false;
    return;
  }
  const progress = Number(seekBarEl.value) / 100;
  audioEl.currentTime = progress * audioEl.duration;
  state.isSeeking = false;
  updateTimeUI();
});

seekBarEl.addEventListener("input", () => {
  if (!audioEl.duration || !Number.isFinite(audioEl.duration)) return;
  const progress = Number(seekBarEl.value) / 100;
  const previewTime = progress * audioEl.duration;
  currentTimeEl.textContent = formatSeconds(previewTime);
  remainingTimeEl.textContent = `-${formatSeconds(audioEl.duration - previewTime)}`;
});

volumeSliderEl.addEventListener("input", () => {
  audioEl.volume = Number(volumeSliderEl.value);
});

// Keep duration metadata in sync when Jamendo exposes it
audioEl.addEventListener("loadedmetadata", () => {
  trackDurationEl.textContent = formatSeconds(Number(audioEl.duration));
});

audioEl.addEventListener("timeupdate", () => {
  updateTimeUI();
});

audioEl.addEventListener("ended", () => {
  if (state.tracks.length === 0) return;
  if (state.loopCurrent) {
    audioEl.currentTime = 0;
    playAudio();
    return;
  }
  if (!state.autoplayNext) {
    pauseAudio();
    return;
  }
  const nextIndex =
    state.currentIndex >= state.tracks.length - 1 ? 0 : state.currentIndex + 1;
  changeTrackIndex(nextIndex, { autoplay: true });
});

// Mirror playback state for UI and schedule UI updates
audioEl.addEventListener("play", () => {
  state.isPlaying = true;
  playPauseButton.textContent = "❚❚";
  scheduleTimeUpdate();
});

audioEl.addEventListener("pause", () => {
  state.isPlaying = false;
  playPauseButton.textContent = "▶";
  cancelTimeUpdate();
});

// Skip tracks that fail to play to keep the experience smooth
audioEl.addEventListener("error", () => {
  const currentTrack = state.tracks[state.currentIndex];
  if (currentTrack && currentTrack.id != null) {
    const id = String(currentTrack.id);
    const previousCount = state.errorCounts[id] || 0;
    if (previousCount < 1) {
      state.errorCounts[id] = previousCount + 1;
      audioEl.load();
      playAudio();
      return;
    }
    state.errorCounts[id] = previousCount + 1;
  }
  setStatus("Playback error. Skipping to next track.", "error");
  const nextIndex =
    state.currentIndex >= state.tracks.length - 1 ? 0 : state.currentIndex + 1;
  changeTrackIndex(nextIndex, { autoplay: true });
});

// Light cleanup to avoid keeping streams alive unnecessarily
window.addEventListener("beforeunload", () => {
  cancelTimeUpdate();
  audioEl.removeAttribute("src");
});

// Initial bootstrap: load default mood without requiring any interaction
fetchTracks({ tag: DEFAULT_TAG });
