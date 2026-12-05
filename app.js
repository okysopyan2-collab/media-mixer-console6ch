const NUM_CHANNELS = 6;
const PRESET_STORAGE_KEY = "media_mixer_console_6ch_presets_v1";

const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;
let masterGainNode = null;
let masterAnalyserNode = null;
let masterFreqData = null;

let masterVolume = 0.5;
let masterPeak = 0;
let presets = loadPresetsFromStorage();

const channels = [];

function faderToDb(fader, isMuted = false) {
  if (isMuted || fader <= 0.0001) return -Infinity;
  return -12 + Math.min(1, Math.max(0, fader)) * 24;
}

function dbToLinearGain(db) {
  if (!Number.isFinite(db)) return 0;
  return Math.pow(10, db / 20);
}

function levelToDb(level) {
  if (level <= 0.0001) return -Infinity;
  const db = 20 * Math.log10(Math.min(1, Math.max(0.0001, level)));
  return Math.max(-60, Math.min(12, db));
}

function formatDb(db, showPlus = true) {
  if (!Number.isFinite(db)) return "-∞ dB";
  const rounded = Math.round(db * 10) / 10;
  const sign = showPlus && rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(1)} dB`;
}

function ensureAudioGraph() {
  if (!audioCtx) {
    audioCtx = new AudioCtx();
    masterGainNode = audioCtx.createGain();
    masterAnalyserNode = audioCtx.createAnalyser();
    masterAnalyserNode.fftSize = 256;
    masterFreqData = new Uint8Array(masterAnalyserNode.frequencyBinCount);

    masterGainNode.connect(masterAnalyserNode);
    masterAnalyserNode.connect(audioCtx.destination);
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }

  channels.forEach((ch) => {
    if (!ch.graphReady && ch.audioEl) {
      const source = audioCtx.createMediaElementSource(ch.audioEl);

      const lowFilter = audioCtx.createBiquadFilter();
      lowFilter.type = "lowshelf";
      lowFilter.frequency.value = 180;

      const midFilter = audioCtx.createBiquadFilter();
      midFilter.type = "peaking";
      midFilter.frequency.value = 1000;
      midFilter.Q.value = 1.0;

      const highFilter = audioCtx.createBiquadFilter();
      highFilter.type = "highshelf";
      highFilter.frequency.value = 4500;

      const gainNode = audioCtx.createGain();
      const analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 256;
      const freqData = new Uint8Array(analyserNode.frequencyBinCount);

      source.connect(lowFilter);
      lowFilter.connect(midFilter);
      midFilter.connect(highFilter);
      highFilter.connect(gainNode);
      gainNode.connect(analyserNode);
      analyserNode.connect(masterGainNode);

      ch.lowFilter = lowFilter;
      ch.midFilter = midFilter;
      ch.highFilter = highFilter;
      ch.gainNode = gainNode;
      ch.analyserNode = analyserNode;
      ch.freqData = freqData;
      ch.graphReady = true;

      applyEqToNode(ch);
    }
  });

  recalculateGains();
}

function applyEqToNode(ch) {
  if (!ch.graphReady) return;
  ch.lowFilter.gain.value = ch.eq.low;
  ch.midFilter.gain.value = ch.eq.mid;
  ch.highFilter.gain.value = ch.eq.high;
}

function recalculateGains() {
  const anySolo = channels.some((c) => c.isSolo);
  const masterDb = faderToDb(masterVolume, false);
  const masterGain = dbToLinearGain(masterDb);

  if (masterGainNode && audioCtx) {
    masterGainNode.gain.setTargetAtTime(masterGain, audioCtx.currentTime, 0.015);
  }

  channels.forEach((ch) => {
    const mutedBySolo = anySolo && !ch.isSolo;
    const isEffectivelyMuted = ch.isMuted || mutedBySolo;
    const chDb = faderToDb(ch.volume, isEffectivelyMuted);
    const chGain = Math.min(4, dbToLinearGain(chDb));

    if (ch.gainNode && audioCtx) {
      ch.gainNode.gain.setTargetAtTime(chGain, audioCtx.currentTime, 0.015);
    }
  });
}

function updateChannelUi(ch) {
  const titleEl = document.getElementById(`title-${ch.id}`);
  titleEl.classList.toggle("playing", ch.isPlaying && !ch.isMuted);
  titleEl.classList.toggle("solo", ch.isSolo);

  document.getElementById(`track-${ch.id}`).textContent = ch.trackName;
  document.getElementById(`play-${ch.id}`).disabled = !ch.hasSource;
  document.getElementById(`play-${ch.id}`).textContent = ch.isPlaying ? "PAUSE" : "PLAY";

  const muteBtn = document.getElementById(`mute-${ch.id}`);
  muteBtn.classList.toggle("mute-active", ch.isMuted);

  const soloBtn = document.getElementById(`solo-${ch.id}`);
  soloBtn.classList.toggle("solo-active", ch.isSolo);

  const faderEl = document.getElementById(`fader-${ch.id}`);
  faderEl.value = ch.volume;

  const faderDb = faderToDb(ch.volume, ch.isMuted);
  const faderDbEl = document.getElementById(`faderDb-${ch.id}`);
  faderDbEl.textContent = formatDb(faderDb);
  faderDbEl.classList.remove("boost", "inf");
  if (!Number.isFinite(faderDb) || ch.isMuted) {
    faderDbEl.classList.add("inf");
  } else if (faderDb > 0.05) {
    faderDbEl.classList.add("boost");
  }

  document.getElementById(`eqLow-${ch.id}`).value = ch.eq.low;
  document.getElementById(`eqMid-${ch.id}`).value = ch.eq.mid;
  document.getElementById(`eqHigh-${ch.id}`).value = ch.eq.high;

  document.getElementById(`eqLowVal-${ch.id}`).textContent =
    `${ch.eq.low > 0 ? "+" : ""}${ch.eq.low.toFixed(1)}`;
  document.getElementById(`eqMidVal-${ch.id}`).textContent =
    `${ch.eq.mid > 0 ? "+" : ""}${ch.eq.mid.toFixed(1)}`;
  document.getElementById(`eqHighVal-${ch.id}`).textContent =
    `${ch.eq.high > 0 ? "+" : ""}${ch.eq.high.toFixed(1)}`;
}

function updateMasterUi() {
  document.getElementById("masterFader").value = masterVolume;
  const mDb = faderToDb(masterVolume, false);
  const mDbEl = document.getElementById("masterFaderDb");
  mDbEl.textContent = formatDb(mDb);
  mDbEl.classList.toggle("boost", mDb > 0.05);
}

function buildChannels() {
  const grid = document.getElementById("channelsGrid");
  grid.innerHTML = "";

  for (let i = 0; i < NUM_CHANNELS; i++) {
    const audioEl = document.createElement("audio");
    audioEl.loop = true;
    audioEl.preload = "metadata";

    const ch = {
      id: i,
      audioEl,
      hasSource: false,
      trackName: "Kosong",
      volume: 0.5,
      isMuted: false,
      isSolo: false,
      isPlaying: false,
      peak: 0,
      eq: { low: 0, mid: 0, high: 0 },
      graphReady: false,
      lowFilter: null,
      midFilter: null,
      highFilter: null,
      gainNode: null,
      analyserNode: null,
      freqData: null
    };
    channels.push(ch);

    audioEl.addEventListener("play", () => {
      ch.isPlaying = true;
      updateChannelUi(ch);
    });
    audioEl.addEventListener("pause", () => {
      ch.isPlaying = false;
      ch.peak = 0;
      updateChannelUi(ch);
    });

    const strip = document.createElement("div");
    strip.className = "channel-strip";
    strip.innerHTML = `
      <div id="title-${i}" class="ch-title">CH ${i + 1}</div>
      <div id="track-${i}" class="track-name">Kosong</div>

      <input id="file-${i}" type="file" accept="audio/*,video/*" style="display:none" />
      <button id="load-${i}" class="btn btn-small">LOAD</button>

      <div class="ms-row">
        <button id="mute-${i}" class="toggle-btn">M</button>
        <button id="solo-${i}" class="toggle-btn">S</button>
      </div>

      <div class="fader-db-line">
        <span id="faderDb-${i}" class="db-readout">0.0 dB</span>
        <button id="resetFader-${i}" class="btn btn-small">0dB</button>
      </div>

      <div class="fader-vu-area">
        <div class="db-scale">
          <span class="plus">+12</span>
          <span>0</span>
          <span>-12</span>
        </div>

        <div class="v-fader-box">
          <input id="fader-${i}" type="range" min="0" max="1" step="0.01" value="0.5" class="v-fader" />
        </div>

        <div class="v-meter-col">
          <div class="v-meter-wrap">
            <div id="meterFill-${i}" class="v-meter-fill"></div>
            <div id="peakLine-${i}" class="v-peak-line"></div>
          </div>
          <span id="meterDb-${i}" class="meter-db-mini">-∞</span>
        </div>
      </div>

      <div class="eq-box">
        <div class="eq-header">
          <span>EQ 3-BAND</span>
          <button id="resetEq-${i}" class="btn btn-small" style="padding:1px 4px;font-size:8px">FLAT</button>
        </div>
        <div class="eq-row">
          <span class="eq-band-lbl">L</span>
          <input id="eqLow-${i}" type="range" min="-12" max="12" step="0.5" value="0" class="eq-slider" />
          <span id="eqLowVal-${i}" class="eq-val">0.0</span>
        </div>
        <div class="eq-row">
          <span class="eq-band-lbl">M</span>
          <input id="eqMid-${i}" type="range" min="-12" max="12" step="0.5" value="0" class="eq-slider" />
          <span id="eqMidVal-${i}" class="eq-val">0.0</span>
        </div>
        <div class="eq-row">
          <span class="eq-band-lbl">H</span>
          <input id="eqHigh-${i}" type="range" min="-12" max="12" step="0.5" value="0" class="eq-slider" />
          <span id="eqHighVal-${i}" class="eq-val">0.0</span>
        </div>
      </div>

      <button id="play-${i}" class="btn btn-accent" style="width:100%" disabled>PLAY</button>
    `;
    grid.appendChild(strip);

    document.getElementById(`load-${i}`).addEventListener("click", () => {
      document.getElementById(`file-${i}`).click();
    });

    document.getElementById(`file-${i}`).addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      ensureAudioGraph();
      audioEl.src = URL.createObjectURL(file);
      ch.hasSource = true;
      ch.trackName = file.name;
      updateChannelUi(ch);
      recalculateGains();
    });

    document.getElementById(`play-${i}`).addEventListener("click", () => {
      if (!ch.hasSource) return;
      ensureAudioGraph();
      if (audioEl.paused) {
        audioEl.play().catch(() => {});
      } else {
        audioEl.pause();
      }
    });

    document.getElementById(`mute-${i}`).addEventListener("click", () => {
      ch.isMuted = !ch.isMuted;
      updateChannelUi(ch);
      recalculateGains();
    });

    document.getElementById(`solo-${i}`).addEventListener("click", () => {
      ch.isSolo = !ch.isSolo;
      channels.forEach(updateChannelUi);
      recalculateGains();
    });

    document.getElementById(`fader-${i}`).addEventListener("input", (e) => {
      ch.volume = parseFloat(e.target.value);
      updateChannelUi(ch);
      recalculateGains();
    });

    document.getElementById(`resetFader-${i}`).addEventListener("click", () => {
      ch.volume = 0.5;
      updateChannelUi(ch);
      recalculateGains();
    });

    document.getElementById(`resetEq-${i}`).addEventListener("click", () => {
      ch.eq = { low: 0, mid: 0, high: 0 };
      applyEqToNode(ch);
      updateChannelUi(ch);
    });

    document.getElementById(`eqLow-${i}`).addEventListener("input", (e) => {
      ch.eq.low = parseFloat(e.target.value);
      applyEqToNode(ch);
      updateChannelUi(ch);
    });

    document.getElementById(`eqMid-${i}`).addEventListener("input", (e) => {
      ch.eq.mid = parseFloat(e.target.value);
      applyEqToNode(ch);
      updateChannelUi(ch);
    });

    document.getElementById(`eqHigh-${i}`).addEventListener("input", (e) => {
      ch.eq.high = parseFloat(e.target.value);
      applyEqToNode(ch);
      updateChannelUi(ch);
    });

    updateChannelUi(ch);
  }
}

document.getElementById("playAllBtn").addEventListener("click", () => {
  ensureAudioGraph();
  channels.forEach((ch) => {
    if (ch.hasSource && ch.audioEl.paused) {
      ch.audioEl.play().catch(() => {});
    }
  });
});

document.getElementById("stopAllBtn").addEventListener("click", () => {
  channels.forEach((ch) => {
    ch.audioEl.pause();
    ch.audioEl.currentTime = 0;
    ch.peak = 0;
  });
});

document.getElementById("resetAllBtn").addEventListener("click", () => {
  masterVolume = 0.5;
  channels.forEach((ch) => {
    ch.volume = 0.5;
    ch.isMuted = false;
    ch.isSolo = false;
    ch.eq = { low: 0, mid: 0, high: 0 };
    applyEqToNode(ch);
    updateChannelUi(ch);
  });
  updateMasterUi();
  recalculateGains();
});

document.getElementById("masterFader").addEventListener("input", (e) => {
  masterVolume = parseFloat(e.target.value);
  updateMasterUi();
  recalculateGains();
});

document.getElementById("resetMasterBtn").addEventListener("click", () => {
  masterVolume = 0.5;
  updateMasterUi();
  recalculateGains();
});

function loadPresetsFromStorage() {
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function savePresetsToStorage() {
  localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(presets));
  document.getElementById("presetCount").textContent = String(presets.length);
}

function renderPresetsModal() {
  const listEl = document.getElementById("presetsList");
  listEl.innerHTML = "";

  if (presets.length === 0) {
    listEl.innerHTML = `<div style="font-size:12px;color:#a89f91">Belum ada preset tersimpan.</div>`;
    return;
  }

  presets.forEach((p, idx) => {
    const row = document.createElement("div");
    row.className = "preset-item";
    row.innerHTML = `
      <span>${p.name}</span>
      <div style="display:flex;gap:4px">
        <button class="btn btn-small btn-accent" data-load="${idx}">Load</button>
        <button class="btn btn-small" data-del="${idx}">Hapus</button>
      </div>
    `;
    listEl.appendChild(row);
  });

  listEl.querySelectorAll("[data-load]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = presets[Number(btn.getAttribute("data-load"))];
      if (!p) return;
      masterVolume = p.masterVolume ?? 0.5;
      (p.channels || []).forEach((item, idx) => {
        const ch = channels[idx];
        if (!ch) return;
        ch.volume = item.volume ?? 0.5;
        ch.isMuted = Boolean(item.isMuted);
        ch.isSolo = Boolean(item.isSolo);
        ch.eq = {
          low: item.eq?.low ?? 0,
          mid: item.eq?.mid ?? 0,
          high: item.eq?.high ?? 0
        };
        applyEqToNode(ch);
        updateChannelUi(ch);
      });
      updateMasterUi();
      recalculateGains();
      document.getElementById("presetsModal").classList.add("hidden");
    });
  });

  listEl.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-del"));
      presets.splice(idx, 1);
      savePresetsToStorage();
      renderPresetsModal();
    });
  });
}

document.getElementById("savePresetBtn").addEventListener("click", () => {
  document.getElementById("presetNameInput").value = `Mix ${presets.length + 1}`;
  document.getElementById("saveModal").classList.remove("hidden");
});

document.getElementById("cancelSaveBtn").addEventListener("click", () => {
  document.getElementById("saveModal").classList.add("hidden");
});

document.getElementById("confirmSaveBtn").addEventListener("click", () => {
  const name = document.getElementById("presetNameInput").value.trim() || `Mix ${presets.length + 1}`;
  const snapshot = {
    name,
    masterVolume,
    channels: channels.map((ch) => ({
      volume: ch.volume,
      isMuted: ch.isMuted,
      isSolo: ch.isSolo,
      eq: { ...ch.eq }
    }))
  };
  presets = presets.filter((item) => item.name.toLowerCase() !== name.toLowerCase());
  presets.unshift(snapshot);
  savePresetsToStorage();
  document.getElementById("saveModal").classList.add("hidden");
});

document.getElementById("presetsBtn").addEventListener("click", () => {
  renderPresetsModal();
  document.getElementById("presetsModal").classList.remove("hidden");
});

document.getElementById("closePresetsBtn").addEventListener("click", () => {
  document.getElementById("presetsModal").classList.add("hidden");
});

function renderMeters() {
  channels.forEach((ch) => {
    let normLevel = 0;
    if (ch.graphReady && ch.isPlaying && !ch.isMuted && ch.analyserNode) {
      ch.analyserNode.getByteFrequencyData(ch.freqData);
      let sum = 0;
      for (let i = 0; i < ch.freqData.length; i++) {
        sum += ch.freqData[i];
      }
      const avg = sum / ch.freqData.length;
      normLevel = Math.min(1, (avg / 140) * 1.25);
    }

    if (normLevel > ch.peak) {
      ch.peak = normLevel;
    } else {
      ch.peak = Math.max(0, ch.peak * 0.94);
    }

    document.getElementById(`meterFill-${ch.id}`).style.height = `${(normLevel * 100).toFixed(1)}%`;
    document.getElementById(`peakLine-${ch.id}`).style.bottom = `${(ch.peak * 100).toFixed(1)}%`;

    const mDb = levelToDb(normLevel);
    document.getElementById(`meterDb-${ch.id}`).textContent = Number.isFinite(mDb)
      ? `${Math.round(mDb)}dB`
      : "-∞";
  });

  let masterNorm = 0;
  if (masterAnalyserNode && masterFreqData && audioCtx && audioCtx.state === "running") {
    masterAnalyserNode.getByteFrequencyData(masterFreqData);
    let sum = 0;
    for (let i = 0; i < masterFreqData.length; i++) {
      sum += masterFreqData[i];
    }
    masterNorm = Math.min(1, (sum / masterFreqData.length / 140) * 1.25);
  }

  if (masterNorm > masterPeak) {
    masterPeak = masterNorm;
  } else {
    masterPeak = Math.max(0, masterPeak * 0.94);
  }

  document.getElementById("masterMeterFill").style.width = `${(masterNorm * 100).toFixed(1)}%`;
  document.getElementById("masterPeakLine").style.left = `${(masterPeak * 100).toFixed(1)}%`;

  const masterDb = levelToDb(masterNorm);
  document.getElementById("masterMeterDb").textContent = formatDb(masterDb);

  requestAnimationFrame(renderMeters);
}

buildChannels();
updateMasterUi();
document.getElementById("presetCount").textContent = String(presets.length);
requestAnimationFrame(renderMeters);
