import { useState, useEffect, useRef } from "react";
import Search from "./Search";
import Player from "./Player";
import TVDisplay from "./TVDisplay";
import Queue from "./Queue";
import Settings, { loadSettings, saveSettings, loadSettingsFromBackend } from "./Settings";
import "./styles.css";

const API = "http://localhost:8765";

export default function App() {
  const audioRef = useRef(null);
  const [currentSong, setCurrentSong] = useState(null);
  const [view, setView] = useState("search");
  const [lastQuery, setLastQuery] = useState("");
  const [lastResults, setLastResults] = useState([]);
  const [isTV, setIsTV] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [lyrics, setLyrics] = useState(null);
  const [activeLine, setActiveLine] = useState(-1);
  const [singerName, setSingerName] = useState("");
  const [queue, setQueue] = useState([]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [exitState, setExitState] = useState(null);
  const [countdown, setCountdown] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState(loadSettings());
  const [karaokeReady, setKaraokeReady] = useState(null); // { seconds, nextSong }

  useEffect(() => {
    if (window.electronAPI?.isTV?.()) setIsTV(true);
    else if (new URLSearchParams(window.location.search).get("tv") === "1") setIsTV(true);
    loadSettingsFromBackend().then(s => setSettings(s)); // Load and apply settings
  }, []);

  useEffect(() => {
    fetchQueue();
    const interval = setInterval(fetchQueue, 3000);
    return () => clearInterval(interval);
  }, []);

  const fetchQueue = async () => {
    try {
      const res = await fetch(`${API}/queue`);
      const data = await res.json();
      setQueue(data.queue || []);
    } catch {}
  };

  const handleEnded = () => {
    setPlaying(false);
    if (queue.length > 0) {
      // Start 10-second countdown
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

  useEffect(() => {
    if (!lyrics?.synced || !lyrics.lines?.length) return;
    const timeMs = currentTime * 1000;
    let newActive = -1;
    for (let i = lyrics.lines.length - 1; i >= 0; i--) {
      if (lyrics.lines[i].time !== null && timeMs >= lyrics.lines[i].time) {
        newActive = i; break;
      }
    }
    setActiveLine(newActive);
  }, [currentTime, lyrics]);

  useEffect(() => {
    if (!window.electronAPI || !currentSong) return;
    window.electronAPI.syncTV({
      activeLine,
      lines: lyrics?.lines || [],
      song: currentSong,
      playing,
      singerName,
      nextSong: queue[0] || null,
    });
  }, [activeLine, playing, singerName, queue]);

  // Select song from search - load but DO NOT autoplay
  const handleSongSelect = (song) => {
    setCurrentSong(song);
    setSingerName("");
    setActiveLine(-1);
    setLyrics(null);
    setView("player");

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setCurrentTime(0);
      setPlaying(false);
      audioRef.current.src = `${API}/audio/${song.filename}`;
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
      await fetch(`${API}/queue/play/${item.id}`, { method: "POST" });
      await fetch(`${API}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: item.video_id, title: item.title }),
      });

      setCurrentSong(item);
      setSingerName(item.singer || "");
      setActiveLine(-1);
      setLyrics(null);
      setView("player");
      // If karaoke mode requested, wait for demucs and auto-switch
      if (item.withKaraoke) {
        // Poll for karaoke file
        const pollKaraoke = setInterval(async () => {
          try {
            const res = await fetch(`${API}/separate/status/${item.video_id}`);
            const data = await res.json();
            if (data.status === "done" && data.karaoke) {
              clearInterval(pollKaraoke);
              // Signal Player to switch to karaoke mode
              setKaraokeReady({ videoId: item.video_id, file: data.karaoke });
            }
          } catch {}
        }, 3000);
      }

      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setCurrentTime(0);
        setPlaying(false);
        // Use original file always - karaoke is handled by Player's mode toggle
        const audioFile = item.filename || (item.video_id + ".mp3");
        audioRef.current.src = `${API}/audio/${audioFile}`;
        audioRef.current.load();
        audioRef.current.volume = volume;
        audioRef.current.addEventListener("canplay", function onCanPlay() {
          audioRef.current.removeEventListener("canplay", onCanPlay);
          audioRef.current.play().catch(() => {});
        });
      }

      fetchLyrics(item);
      fetchQueue();
    } catch {}
  };

  const fetchLyrics = async (song) => {
    try {
      const cached = await fetch(`${API}/transcribe/status/${song.video_id}`).then(r => r.json());
      if (cached.status === "done" && cached.lines?.length > 0) {
        setLyrics(cached); return;
      }
    } catch {}
    try {
      const data = await fetch(`${API}/lyrics?artist=${encodeURIComponent(song.parsed_artist || "")}&title=${encodeURIComponent(song.parsed_title || song.title || "")}&video_id=${song.video_id}`).then(r => r.json());
      setLyrics(data);
    } catch {}
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (playing) audioRef.current.pause();
    else audioRef.current.play();
  };

  const handleVolume = (val) => {
    setVolume(val);
    if (audioRef.current) audioRef.current.volume = val;
  };

  const handleSeek = (val) => {
    if (audioRef.current) { audioRef.current.currentTime = val; setCurrentTime(val); }
  };

  const formatTime = (s) => {
    if (!s || isNaN(s)) return "0:00";
    return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, "0")}`;
  };

  if (isTV) return <TVDisplay />;

  return (
    <div className="app">
      <audio
        ref={audioRef}
        onTimeUpdate={e => setCurrentTime(e.target.currentTime)}
        onDurationChange={e => setDuration(e.target.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={handleEnded}
      />

      <div className="scanlines" />
      <header className="app-header">
        <div className="logo" onClick={() => setView("search")} style={{ cursor: "pointer" }}>
          <span className="logo-icon">🎤</span>
          <span className="logo-text">KARAOKE</span>
          <span className="logo-sub">STUDIO BY HIZOKA</span>
        </div>
        <div className="header-right">
          <button className="exit-btn" onClick={() => setExitState("confirm")}>✕ Salir</button>
          {view === "player" && (
            <button className="back-btn" onClick={() => setView("search")}>← Buscar</button>
          )}
        </div>
      </header>

      <Queue onPlaySong={handlePlayFromQueue} queue={queue} onQueueChange={fetchQueue} />

      <main className="app-main">
        {view === "search" ? (
          <Search
            onSongSelect={handleSongSelect}
            savedQuery={lastQuery}
            savedResults={lastResults}
            onQueryChange={setLastQuery}
            onResultsChange={setLastResults}
          />
        ) : (
          <Player
            song={currentSong}
            onBack={() => setView("search")}
            audioRef={audioRef}
            playing={playing}
            currentTime={currentTime}
            duration={duration}
            volume={volume}
            lyrics={lyrics}
            activeLine={activeLine}
            singerName={singerName}
            onSingerNameChange={setSingerName}
            onTogglePlay={togglePlay}
            onSeek={handleSeek}
            onVolume={handleVolume}
            onLyricsChange={setLyrics}
            formatTime={formatTime}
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
              {singerName && <p className="mini-singer">👤 {singerName}</p>}
            </div>
            <button className="mini-tv-btn" onClick={() => {
              if (window.electronAPI) window.electronAPI.openTV({
                activeLine,
                lines: lyrics?.lines || [],
                song: currentSong,
                playing,
                singerName,
                nextSong: queue[0] || null,
              });
            }}>📺</button>
          </div>
          <div className="mini-controls">
            <input type="range" className="mini-progress" min={0} max={duration || 100} step={0.1} value={currentTime} onChange={e => handleSeek(parseFloat(e.target.value))} />
            <div className="mini-btns">
              <button className="mini-play-btn" onClick={togglePlay}>{playing ? "⏸" : "▶"}</button>
              <span className="mini-time">{formatTime(currentTime)} / {formatTime(duration)}</span>
              <span>🔈</span>
              <input type="range" className="mini-volume" min={0} max={1} step={0.01} value={volume} onChange={e => handleVolume(parseFloat(e.target.value))} />
              <span>🔊</span>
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
              {countdown.nextSong?.singer && <span className="countdown-singer">👤 {countdown.nextSong.singer} — </span>}
              <strong>{countdown.nextSong?.parsed_title || countdown.nextSong?.title}</strong>
            </p>
            <button className="countdown-skip" onClick={() => { setCountdown(null); handlePlayFromQueue(countdown.nextSong); }}>
              ▶ Reproducir ahora
            </button>
          </div>
        </div>
      )}

      {/* Settings button */}
      <button className="settings-fab" onClick={() => setShowSettings(true)}>⚙️</button>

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