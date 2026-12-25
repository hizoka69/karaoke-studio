import { useState, useEffect, useRef } from "react";
import { API } from "./api";
import Search from "./Search";
import Player from "./Player";
import TVDisplay from "./TVDisplay";
import Queue from "./Queue";
import SetupWizard from "./SetupWizard";
import Icon from "./Icons";
import Settings, { loadSettings, loadSettingsFromBackend } from "./Settings";
import "./styles.css";

function loadSavedOffset(videoId) {
  if (!videoId) return 0;
  try {
    const map = JSON.parse(localStorage.getItem("karaoke_lyrics_offsets") || "{}");
    const val = Number(map[videoId]);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

function saveOffset(videoId, offset) {
  if (!videoId) return;
  try {
    const map = JSON.parse(localStorage.getItem("karaoke_lyrics_offsets") || "{}");
    if (offset === 0) delete map[videoId];
    else map[videoId] = offset;
    localStorage.setItem("karaoke_lyrics_offsets", JSON.stringify(map));
  } catch {}
}

function computeActiveLyricPosition(lyricsObj, timeSec, offsetSec, prevLine = -1) {
  if (!lyricsObj?.synced || !lyricsObj.lines?.length) {
    return { line: -1, word: -1 };
  }
  const lines = lyricsObj.lines;
  const timeMs = (timeSec + offsetSec) * 1000;
  let newActive = -1;

  // Fast O(1) path during normal sequential playback
  if (
    prevLine >= 0 &&
    prevLine < lines.length &&
    lines[prevLine].time !== null &&
    timeMs >= lines[prevLine].time
  ) {
    let nextIdx = prevLine + 1;
    while (nextIdx < lines.length && lines[nextIdx].time === null) nextIdx++;
    if (nextIdx >= lines.length || timeMs < lines[nextIdx].time) {
      newActive = prevLine;
    } else {
      let afterNext = nextIdx + 1;
      while (afterNext < lines.length && lines[afterNext].time === null) afterNext++;
      if (afterNext >= lines.length || timeMs < lines[afterNext].time) {
        newActive = nextIdx;
      }
    }
  }

  if (newActive === -1) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (lines[i].time !== null && timeMs >= lines[i].time) {
        newActive = i;
        break;
      }
    }
  }

  let newWord = -1;
  if (newActive >= 0 && lines[newActive]?.words?.length) {
    const words = lines[newActive].words;
    for (let w = words.length - 1; w >= 0; w--) {
      if (timeMs >= words[w].start) {
        newWord = w;
        break;
      }
    }
  }

  return { line: newActive, word: newWord };
}

export default function App() {
  const audioRef = useRef(null);
  const vocalsAudioRef = useRef(null);
  const currentVideoIdRef = useRef(null);
  const karaokePollRef = useRef(null);
  const canplayHandlerRef = useRef(null);
  const lyricsRef = useRef(null);
  const lyricsOffsetRef = useRef(0);
  const activeLineRef = useRef(-1);
  const activeWordRef = useRef(-1);
  const playingRef = useRef(false);
  const lastUiTimeRef = useRef(0);
  const lastQueueSigRef = useRef("");

  const [currentSong, setCurrentSong] = useState(null);
  const [view, setView] = useState("search");
  const [lastQuery, setLastQuery] = useState("");
  const [lastResults, setLastResults] = useState([]);
  const [lastArtists, setLastArtists] = useState([]);
  const [lastArtistState, setLastArtistState] = useState(null);
  const [isTV, setIsTV] = useState(false);
  const [isSetup, setIsSetup] = useState(
    () =>
      Boolean(window.electronAPI?.isSetup?.()) ||
      new URLSearchParams(window.location.search).get("setup") === "1"
  );
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [vocalGuideVolume, setVocalGuideVolume] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [lyrics, setLyrics] = useState(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsOffset, setLyricsOffset] = useState(0);
  const [activeLine, setActiveLine] = useState(-1);
  const [activeWord, setActiveWord] = useState(-1);
  const [singerName, setSingerName] = useState("");
  const [queue, setQueue] = useState([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [exitState, setExitState] = useState(null);
  const [countdown, setCountdown] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState(loadSettings());
  const [karaokeReady, setKaraokeReady] = useState(null); // { videoId, file, vocals }
  const [updateBanner, setUpdateBanner] = useState(null); // { latestVersion, downloadUrl, releaseUrl }

  lyricsRef.current = lyrics;
  lyricsOffsetRef.current = lyricsOffset;
  playingRef.current = playing;

  const pushTVTick = (line, word, isPlaying) => {
    window.electronAPI?.syncTVTick?.({
      activeLine: line,
      activeWord: word,
      playing: Boolean(isPlaying),
    });
  };

  const syncLyricPosition = (
    timeSec,
    { forceTick = false, overrideLyrics, overrideOffset, overridePlaying } = {}
  ) => {
    const targetLyrics = overrideLyrics !== undefined ? overrideLyrics : lyricsRef.current;
    const targetOffset = overrideOffset !== undefined ? overrideOffset : lyricsOffsetRef.current;
    const targetPlaying = overridePlaying !== undefined ? overridePlaying : playingRef.current;

    const { line, word } = computeActiveLyricPosition(
      targetLyrics,
      timeSec,
      targetOffset,
      activeLineRef.current
    );

    const changed = line !== activeLineRef.current || word !== activeWordRef.current;
    if (changed || forceTick) {
      activeLineRef.current = line;
      activeWordRef.current = word;
      pushTVTick(line, word, targetPlaying);
    }
    if (changed) {
      setActiveLine(line);
      setActiveWord(word);
    }
  };

  const clearKaraokePoll = () => {
    if (karaokePollRef.current) {
      clearInterval(karaokePollRef.current);
      karaokePollRef.current = null;
    }
  };

  const clearCanPlayHandler = () => {
    if (audioRef.current && canplayHandlerRef.current) {
      audioRef.current.removeEventListener("canplay", canplayHandlerRef.current);
      canplayHandlerRef.current = null;
    }
  };

  const resetVocalsTrack = () => {
    setVocalGuideVolume(0);
    if (vocalsAudioRef.current) {
      vocalsAudioRef.current.pause();
      vocalsAudioRef.current.removeAttribute("src");
      vocalsAudioRef.current.load();
    }
  };

  useEffect(() => {
    if (isSetup) return;
    const tvMode =
      window.electronAPI?.isTV?.() ||
      new URLSearchParams(window.location.search).get("tv") === "1";
    if (tvMode) {
      setIsTV(true);
      return;
    }

    loadSettingsFromBackend().then(s => {
      setSettings(s);
      if (s.windowMode && window.electronAPI?.setWindowMode) {
        window.electronAPI.setWindowMode(s.windowMode);
      }
    });

    // Silent check for newer GitHub Release 4s after startup
    const updateTimer = setTimeout(() => {
      window.electronAPI?.checkForUpdates?.()
        .then(res => {
          if (res?.ok && res?.updateAvailable) {
            setUpdateBanner(res);
          }
        })
        .catch(() => {});
    }, 4000);
    return () => clearTimeout(updateTimer);
  }, [isSetup]);

  // Global keyboard shortcuts (Space, Left/Right seek, Up/Down volume, F fullscreen, Esc close)
  useEffect(() => {
    if (isSetup || isTV) return;
    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      const isTyping = tag === "input" || tag === "textarea" || e.target?.isContentEditable;

      if (e.key === "Escape") {
        if (exitState) { setExitState(null); return; }
        if (showSettings) { setShowSettings(false); return; }
        if (isFullscreen) { setIsFullscreen(false); return; }
        return;
      }

      if (isTyping || showSettings || exitState) return;
      if (!currentSong) return;

      if (e.code === "Space" && tag !== "button") {
        e.preventDefault();
        if (audioRef.current) {
          if (audioRef.current.paused) audioRef.current.play().catch(() => {});
          else audioRef.current.pause();
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const next = Math.max(0, (audioRef.current?.currentTime || 0) - 5);
        handleSeek(next);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const maxT = audioRef.current?.duration || duration || 0;
        const next = Math.min(maxT, (audioRef.current?.currentTime || 0) + 5);
        handleSeek(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        handleVolume(Math.min(1, Number((volume + 0.05).toFixed(2))));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        handleVolume(Math.max(0, Number((volume - 0.05).toFixed(2))));
      } else if (e.key.toLowerCase() === "f" && view === "player") {
        e.preventDefault();
        setIsFullscreen(prev => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSetup, isTV, exitState, showSettings, isFullscreen, currentSong, view, duration, volume]);

  useEffect(() => () => {
    clearKaraokePoll();
    clearCanPlayHandler();
  }, []);

  useEffect(() => {
    if (isSetup) return;
    fetchQueue();
    const interval = setInterval(fetchQueue, 3000);
    return () => clearInterval(interval);
  }, [isSetup]);

  // 60 FPS smooth playhead loop: computes & pushes TV ticks directly before React renders,
  // and throttles progress-slider state updates to ~10 Hz to keep control UI ultra-responsive.
  useEffect(() => {
    if (!playing) return;
    let rafId = null;

    const tick = (now) => {
      const main = audioRef.current;
      if (main) {
        const t = main.currentTime;
        syncLyricPosition(t);

        if (now - lastUiTimeRef.current >= 100) {
          lastUiTimeRef.current = now;
          setCurrentTime(t);
        }

        const vocals = vocalsAudioRef.current;
        if (vocals && vocals.src && vocalGuideVolume > 0 && !vocals.paused) {
          if (Math.abs(vocals.currentTime - t) > 0.08) {
            vocals.currentTime = t;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [playing, vocalGuideVolume]);

  // Keep display awake while playing or in fullscreen karaoke mode (TV window also enforces this in Electron)
  useEffect(() => {
    if (isSetup || isTV) return;
    const shouldStayAwake = playing || isFullscreen;
    window.electronAPI?.setKeepAwake?.(shouldStayAwake);
    return () => {
      window.electronAPI?.setKeepAwake?.(false);
    };
  }, [isSetup, isTV, playing, isFullscreen]);

  // Sync Discord Rich Presence enable flag
  useEffect(() => {
    if (isTV) return;
    window.electronAPI?.setDiscordEnabled?.(settings.discordRpc !== false);
  }, [isTV, settings.discordRpc]);

  // Sync live song / idle status to Discord Rich Presence
  useEffect(() => {
    if (isSetup || isTV || settings.discordRpc === false) return;
    if (!currentSong) {
      window.electronAPI?.updateDiscordPresence?.(null);
      return;
    }
    const isKaraoke =
      Boolean(audioRef.current?.src?.includes("_karaoke")) ||
      karaokeReady?.video_id === currentSong.video_id;
    window.electronAPI?.updateDiscordPresence?.({
      title: currentSong.parsed_title || currentSong.title || "",
      artist: currentSong.parsed_artist || currentSong.channel || "",
      playing,
      isKaraoke,
      duration: duration || currentSong.duration || 0,
      currentTime: audioRef.current?.currentTime || 0,
    });
  }, [
    isSetup,
    isTV,
    settings.discordRpc,
    currentSong?.video_id,
    playing,
    duration,
    karaokeReady?.video_id,
  ]);

  // Keep vocal guide playback & volume locked to main audio
  useEffect(() => {
    const vocals = vocalsAudioRef.current;
    if (!vocals) return;
    vocals.volume = Math.max(0, Math.min(1, volume * vocalGuideVolume));
  }, [volume, vocalGuideVolume]);

  const fetchQueue = async () => {
    try {
      const res = await fetch(`${API}/queue`);
      if (!res.ok) return;
      const data = await res.json();
      const nextQueue = data.queue || [];
      const sig = JSON.stringify(nextQueue);
      if (sig !== lastQueueSigRef.current) {
        lastQueueSigRef.current = sig;
        setQueue(nextQueue);
      }
    } catch {}
  };

  const handleAudioPlay = () => {
    playingRef.current = true;
    setPlaying(true);
    const main = audioRef.current;
    if (main) {
      syncLyricPosition(main.currentTime, { forceTick: true, overridePlaying: true });
    } else {
      pushTVTick(activeLineRef.current, activeWordRef.current, true);
    }
    const vocals = vocalsAudioRef.current;
    if (vocals && vocals.src && vocalGuideVolume > 0 && main) {
      vocals.currentTime = main.currentTime;
      vocals.volume = Math.max(0, Math.min(1, volume * vocalGuideVolume));
      vocals.play().catch(() => {});
    }
  };

  const handleAudioPause = () => {
    playingRef.current = false;
    setPlaying(false);
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime);
    }
    pushTVTick(activeLineRef.current, activeWordRef.current, false);
    if (vocalsAudioRef.current) {
      vocalsAudioRef.current.pause();
    }
  };

  const handleEnded = () => {
    playingRef.current = false;
    setPlaying(false);
    pushTVTick(activeLineRef.current, activeWordRef.current, false);
    if (vocalsAudioRef.current) {
      vocalsAudioRef.current.pause();
    }
    if (queue.length > 0) {
      setCountdown({ seconds: settings.countdownSeconds || 10, nextSong: queue[0] });
    }
  };

  useEffect(() => {
    if (!countdown) return;
    if (countdown.seconds <= 0) {
      setCountdown(null);
      handlePlayFromQueue(countdown.nextSong);
      return;
    }
    const timer = setTimeout(() => {
      setCountdown(prev => prev ? { ...prev, seconds: prev.seconds - 1 } : null);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  // Re-sync active line/word immediately whenever lyrics or lyricsOffset change
  useEffect(() => {
    syncLyricPosition(audioRef.current?.currentTime || 0, {
      forceTick: true,
      overrideLyrics: lyrics,
      overrideOffset: lyricsOffset,
    });
  }, [lyrics, lyricsOffset]);

  // Send heavy TV metadata ONLY when song, lyrics, singer, next song, or venue actually change
  // (never on every word/line tick)
  const nextQueueSong = queue[0] || null;
  const nextQueueSongKey = nextQueueSong
    ? `${nextQueueSong.id || nextQueueSong.video_id || ""}|${nextQueueSong.singer || ""}`
    : "";

  useEffect(() => {
    if (!window.electronAPI || !currentSong) return;
    if (window.electronAPI.syncTVMeta) {
      window.electronAPI.syncTVMeta({
        lines: lyrics?.lines || [],
        song: currentSong,
        singerName,
        nextSong: nextQueueSong,
        venueName: settings.venueName || "",
      });
    } else {
      window.electronAPI.syncTV?.({
        activeLine: activeLineRef.current,
        activeWord: activeWordRef.current,
        lines: lyrics?.lines || [],
        song: currentSong,
        playing: playingRef.current,
        singerName,
        nextSong: nextQueueSong,
        venueName: settings.venueName || "",
      });
    }
  }, [currentSong, lyrics, singerName, nextQueueSongKey, settings.venueName]);

  const handleLyricsOffsetChange = (newOffset) => {
    const clamped = Math.max(-15, Math.min(15, newOffset));
    lyricsOffsetRef.current = clamped;
    setLyricsOffset(clamped);
    syncLyricPosition(audioRef.current?.currentTime || 0, {
      forceTick: true,
      overrideOffset: clamped,
    });
    if (currentSong?.video_id) {
      saveOffset(currentSong.video_id, clamped);
    }
  };

  // Select song from search - load but DO NOT autoplay
  const handleSongSelect = (song) => {
    clearKaraokePoll();
    clearCanPlayHandler();
    resetVocalsTrack();
    setKaraokeReady(null);

    currentVideoIdRef.current = song.video_id;
    activeLineRef.current = -1;
    activeWordRef.current = -1;
    playingRef.current = false;
    lyricsRef.current = null;
    const savedOff = loadSavedOffset(song.video_id);
    lyricsOffsetRef.current = savedOff;
    setCurrentSong(song);
    setSingerName("");
    setActiveLine(-1);
    setActiveWord(-1);
    setLyricsOffset(savedOff);
    setLyrics(null);
    setView("player");
    pushTVTick(-1, -1, false);

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      setPlaying(false);
      audioRef.current.src = `${API}/audio/${encodeURIComponent(song.filename)}`;
      audioRef.current.load();
      audioRef.current.volume = volume;
    }

    fetchLyrics(song);

    fetch(`${API}/queue/current`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ song, singer: "" }),
    }).catch(() => {});
  };

  // Play from queue - autoplay
  const handlePlayFromQueue = async (item) => {
    try {
      clearKaraokePoll();
      clearCanPlayHandler();
      resetVocalsTrack();
      setKaraokeReady(null);

      await fetch(`${API}/queue/play/${item.id}`, { method: "POST" });
      const dlRes = await fetch(`${API}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: item.video_id, title: item.title }),
      });
      if (!dlRes.ok) throw new Error("Download failed");
      const dlData = await dlRes.json();
      const audioFile = dlData.filename || item.filename || `${item.video_id}.mp3`;
      const preparedSong = { ...item, filename: audioFile };

      currentVideoIdRef.current = preparedSong.video_id;
      activeLineRef.current = -1;
      activeWordRef.current = -1;
      playingRef.current = false;
      lyricsRef.current = null;
      const savedOff = loadSavedOffset(preparedSong.video_id);
      lyricsOffsetRef.current = savedOff;
      setCurrentSong(preparedSong);
      setSingerName(preparedSong.singer || "");
      setActiveLine(-1);
      setActiveWord(-1);
      setLyricsOffset(savedOff);
      setLyrics(null);
      setView("player");
      pushTVTick(-1, -1, false);

      if (preparedSong.withKaraoke) {
        const targetVideoId = preparedSong.video_id;
        const checkKaraoke = async () => {
          try {
            const res = await fetch(`${API}/separate/status/${targetVideoId}`);
            if (!res.ok) return;
            const data = await res.json();
            if (currentVideoIdRef.current !== targetVideoId) {
              clearKaraokePoll();
              return;
            }
            if (data.status === "done" && data.karaoke) {
              clearKaraokePoll();
              setKaraokeReady({ videoId: targetVideoId, file: data.karaoke, vocals: data.vocals || null });
            } else if (data.status === "error" || data.status === "not_started") {
              clearKaraokePoll();
            }
          } catch {}
        };
        checkKaraoke();
        karaokePollRef.current = setInterval(checkKaraoke, 3000);
      }

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setCurrentTime(0);
        setPlaying(false);
        audioRef.current.src = `${API}/audio/${encodeURIComponent(audioFile)}`;
        audioRef.current.load();
        audioRef.current.volume = volume;
        const onCanPlay = () => {
          clearCanPlayHandler();
          audioRef.current?.play().catch(() => {});
        };
        canplayHandlerRef.current = onCanPlay;
        audioRef.current.addEventListener("canplay", onCanPlay);
      }

      fetchLyrics(preparedSong);
      fetchQueue();
    } catch {}
  };

  const fetchLyrics = async (song) => {
    const targetVideoId = song.video_id;
    setLyricsLoading(true);
    try {
      try {
        const res = await fetch(`${API}/transcribe/status/${targetVideoId}`);
        if (res.ok) {
          const cached = await res.json();
          if (cached.status === "done" && cached.lines?.length > 0) {
            if (currentVideoIdRef.current === targetVideoId) setLyrics(cached);
            return;
          }
        }
      } catch {}

      try {
        const durParam = song.duration ? `&duration=${encodeURIComponent(song.duration)}` : "";
        const res = await fetch(
          `${API}/lyrics?artist=${encodeURIComponent(song.parsed_artist || "")}&title=${encodeURIComponent(song.parsed_title || song.title || "")}&video_id=${encodeURIComponent(targetVideoId)}${durParam}`
        );
        if (res.ok) {
          const data = await res.json();
          if (currentVideoIdRef.current === targetVideoId) setLyrics(data);
        } else if (currentVideoIdRef.current === targetVideoId) {
          setLyrics({ found: false, synced: false, lines: [] });
        }
      } catch {
        if (currentVideoIdRef.current === targetVideoId) {
          setLyrics({ found: false, synced: false, lines: [] });
        }
      }
    } finally {
      if (currentVideoIdRef.current === targetVideoId) {
        setLyricsLoading(false);
      }
    }
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (playing) audioRef.current.pause();
    else audioRef.current.play().catch(() => {});
  };

  const handleVolume = (val) => {
    setVolume(val);
    if (audioRef.current) audioRef.current.volume = val;
    if (vocalsAudioRef.current) vocalsAudioRef.current.volume = Math.max(0, Math.min(1, val * vocalGuideVolume));
  };

  const handleSeek = (val) => {
    if (audioRef.current) {
      audioRef.current.currentTime = val;
      lastUiTimeRef.current = performance.now();
      setCurrentTime(val);
      syncLyricPosition(val, { forceTick: true });
    }
    if (vocalsAudioRef.current && vocalsAudioRef.current.src) {
      vocalsAudioRef.current.currentTime = val;
    }
  };

  const formatTime = (s) => {
    if (!s || isNaN(s)) return "0:00";
    return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
  };

  if (isSetup) return <SetupWizard />;
  if (isTV) return <TVDisplay />;

  return (
    <div className="app">
      <audio
        ref={audioRef}
        onTimeUpdate={e => {
          if (!playingRef.current) setCurrentTime(e.target.currentTime);
        }}
        onDurationChange={e => setDuration(e.target.duration)}
        onPlay={handleAudioPlay}
        onPause={handleAudioPause}
        onEnded={handleEnded}
      />
      <audio ref={vocalsAudioRef} preload="auto" />

      <div className="scanlines" />
      <header className="app-header">
        <div className="logo" onClick={() => setView("search")} style={{ cursor: "pointer" }}>
          <img src="./logo.svg" alt="Kantora" className="logo-brand-svg" />
          <span className="logo-text">KANTORA</span>
          <span className="logo-sub">BY HIZOKA</span>
        </div>
        <div className="header-right">
          <button className="exit-btn" onClick={() => setExitState("confirm")}>
            <Icon name="x" size={14} /> Salir
          </button>
          {view === "player" && (
            <button className="back-btn" onClick={() => setView("search")}>
              <Icon name="arrow-left" size={15} /> Buscar
            </button>
          )}
        </div>
      </header>

      {updateBanner && !isFullscreen && (
        <div className="update-banner">
          <span className="icon-row">
            <Icon name="sparkles" size={16} /> Nueva versión <strong>v{updateBanner.latestVersion}</strong> disponible
          </span>
          <div className="update-banner-actions">
            <button
              className="update-download-btn"
              onClick={() => {
                const url = updateBanner.downloadUrl || updateBanner.releaseUrl;
                if (window.electronAPI?.openExternal) window.electronAPI.openExternal(url);
                else window.open(url, "_blank");
              }}
            >
              <Icon name="download" size={14} /> Descargar
            </button>
            <button className="update-dismiss-btn" onClick={() => setUpdateBanner(null)} aria-label="Cerrar aviso">
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>
      )}

      <Queue onPlaySong={handlePlayFromQueue} queue={queue} onQueueChange={fetchQueue} />

      <main className="app-main">
        {view === "search" ? (
          <Search
            onSongSelect={handleSongSelect}
            savedQuery={lastQuery}
            savedResults={lastResults}
            savedArtists={lastArtists}
            savedArtistState={lastArtistState}
            onQueryChange={setLastQuery}
            onResultsChange={setLastResults}
            onArtistsChange={setLastArtists}
            onArtistStateChange={setLastArtistState}
          />
        ) : (
          <Player
            song={currentSong}
            onBack={() => setView("search")}
            audioRef={audioRef}
            vocalsAudioRef={vocalsAudioRef}
            playing={playing}
            currentTime={currentTime}
            duration={duration}
            volume={volume}
            vocalGuideVolume={vocalGuideVolume}
            onVocalGuideVolumeChange={setVocalGuideVolume}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            activeLine={activeLine}
            activeWord={activeWord}
            lyricsOffset={lyricsOffset}
            onLyricsOffsetChange={handleLyricsOffsetChange}
            singerName={singerName}
            nextSong={queue[0] || null}
            venueName={settings.venueName || ""}
            onTogglePlay={togglePlay}
            onSeek={handleSeek}
            onVolume={handleVolume}
            onLyricsChange={setLyrics}
            formatTime={formatTime}
            fullscreen={isFullscreen}
            onFullscreenChange={setIsFullscreen}
            karaokeReady={karaokeReady}
            onKaraokeReadyConsumed={() => setKaraokeReady(null)}
          />
        )}
      </main>

      {/* Mini player */}
      {currentSong && !isFullscreen && (
        <div className="mini-player">
          <div className="mini-top-row">
            <img
              src={currentSong.thumbnail}
              alt=""
              className="mini-thumb"
              onClick={() => setView("player")}
              style={{ cursor: "pointer" }}
            />
            <div className="mini-info" onClick={() => setView("player")} style={{ cursor: "pointer" }}>
              <p className="mini-title">{currentSong.parsed_title}</p>
              {singerName && <p className="mini-singer"><Icon name="user" size={12} /> {singerName}</p>}
            </div>
            <button className="mini-tv-btn" title="Abrir en TV" onClick={() => {
              if (window.electronAPI) window.electronAPI.openTV({
                activeLine,
                activeWord,
                lines: lyrics?.lines || [],
                song: currentSong,
                playing,
                singerName,
                nextSong: queue[0] || null,
                venueName: settings.venueName || "",
              });
            }}><Icon name="tv" size={16} /></button>
          </div>
          <div className="mini-controls">
            <input type="range" className="mini-progress" min={0} max={duration || 100} step={0.1} value={currentTime} onChange={e => handleSeek(parseFloat(e.target.value))} />
            <div className="mini-btns">
              <button className="mini-play-btn" onClick={togglePlay} aria-label={playing ? "Pausar" : "Reproducir"}>
                <Icon name={playing ? "pause" : "play"} size={13} />
              </button>
              <span className="mini-time">{formatTime(currentTime)} / {formatTime(duration)}</span>
              <Icon name="volume-low" size={14} />
              <input type="range" className="mini-volume" min={0} max={1} step={0.01} value={volume} onChange={e => handleVolume(parseFloat(e.target.value))} />
              <Icon name="volume-high" size={14} />
            </div>
          </div>
        </div>
      )}

      {/* Countdown overlay */}
      {countdown && (
        <div className="countdown-overlay">
          <div className="countdown-box">
            <p className="countdown-label">Siguiente canción en</p>
            <div className="countdown-number">{countdown.seconds}</div>
            <p className="countdown-song">
              {countdown.nextSong?.singer && (
                <span className="countdown-singer"><Icon name="user" size={15} /> {countdown.nextSong.singer} — </span>
              )}
              <strong>{countdown.nextSong?.parsed_title || countdown.nextSong?.title}</strong>
            </p>
            <button className="countdown-skip" onClick={() => { setCountdown(null); handlePlayFromQueue(countdown.nextSong); }}>
              <Icon name="play" size={14} /> Reproducir ahora
            </button>
          </div>
        </div>
      )}

      {/* Settings button */}
      <button className="settings-fab" onClick={() => setShowSettings(true)} title="Ajustes">
        <Icon name="settings" size={20} />
      </button>

      {showSettings && (
        <Settings
          onClose={() => setShowSettings(false)}
          onSettingsChange={setSettings}
        />
      )}

      {/* Exit confirm */}
      {exitState === "confirm" && (
        <div className="exit-overlay">
          <div className="exit-modal">
            <h2 className="exit-title">¿Seguro que quieres salir?</h2>
            <div className="exit-btns">
              <button className="exit-yes" onClick={() => {
                if (window.electronAPI?.quit) window.electronAPI.quit();
                else window.close();
              }}>Sí, salir</button>
              <button className="exit-no" onClick={() => setExitState(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
