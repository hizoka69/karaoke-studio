import { useState, useEffect, useRef } from "react";
import { API } from "./api";

export default function Player({
  song, onBack, audioRef, playing, currentTime, duration, volume,
  lyrics, lyricsLoading, activeLine, singerName, nextSong, venueName,
  onTogglePlay, onSeek, onVolume, onLyricsChange, formatTime, onFullscreenChange,
  karaokeReady, onKaraokeReadyConsumed,
}) {
  const lyricsRef = useRef(null);
  const pollRef = useRef(null);
  const transcribePollRef = useRef(null);
  const metadataHandlerRef = useRef(null);

  const [fullscreen, setFullscreen] = useState(false);
  const [mode, setMode] = useState("original");
  const [sepStatus, setSepStatus] = useState("idle");
  const [karaokeFile, setKaraokeFile] = useState(null);
  const [transcribeStatus, setTranscribeStatus] = useState("idle");
  const [semitones, setSemitones] = useState(0);
  const [pitchLoading, setPitchLoading] = useState(false);

  const clearPolls = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    if (transcribePollRef.current) {
      clearInterval(transcribePollRef.current);
      transcribePollRef.current = null;
    }
  };

  const switchAudioSource = (filename) => {
    const audio = audioRef?.current;
    if (!audio || !filename) return;

    const newSrc = `${API}/audio/${encodeURIComponent(filename)}`;
    if (audio.src === newSrc) return;

    const wasPlaying = !audio.paused;
    const savedTime = audio.currentTime || 0;

    if (metadataHandlerRef.current) {
      audio.removeEventListener("loadedmetadata", metadataHandlerRef.current);
      metadataHandlerRef.current = null;
    }

    const onLoadedMetadata = () => {
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      metadataHandlerRef.current = null;
      if (savedTime > 0) {
        audio.currentTime = isFinite(audio.duration)
          ? Math.min(savedTime, audio.duration)
          : savedTime;
      }
      if (wasPlaying) {
        audio.play().catch(() => {});
      }
    };

    metadataHandlerRef.current = onLoadedMetadata;
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.src = newSrc;
    audio.load();
  };

  const startPolling = (videoId) => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${API}/separate/status/${videoId}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "done" && data.karaoke) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setSepStatus("done");
          setKaraokeFile(data.karaoke);
        } else if (data.status === "error") {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setSepStatus("error");
        }
      } catch {}
    }, 3000);
  };

  const startTranscribePolling = (videoId) => {
    if (transcribePollRef.current) clearInterval(transcribePollRef.current);
    transcribePollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${API}/transcribe/status/${videoId}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "done") {
          clearInterval(transcribePollRef.current);
          transcribePollRef.current = null;
          setTranscribeStatus("done");
          onLyricsChange(data);
        } else if (data.status === "error") {
          clearInterval(transcribePollRef.current);
          transcribePollRef.current = null;
          setTranscribeStatus("error");
        }
      } catch {}
    }, 4000);
  };

  // Reset state and check cached separation/transcription status when song changes
  useEffect(() => {
    if (!song?.video_id) return;
    let cancelled = false;

    clearPolls();
    setMode("original");
    setSepStatus("idle");
    setKaraokeFile(null);
    setTranscribeStatus("idle");
    setSemitones(0);
    setPitchLoading(false);
    setFullscreen(false);
    onFullscreenChange?.(false);

    fetch(`${API}/separate/status/${song.video_id}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        if (data.status === "done" && data.karaoke) {
          setSepStatus("done");
          setKaraokeFile(data.karaoke);
        } else if (data.status === "processing") {
          setSepStatus("processing");
          startPolling(song.video_id);
        }
      })
      .catch(() => {});

    fetch(`${API}/transcribe/status/${song.video_id}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        if (data.status === "processing") {
          setTranscribeStatus("processing");
          startTranscribePolling(song.video_id);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      clearPolls();
    };
  }, [song?.video_id]);

  // Clean up audio listener on unmount
  useEffect(() => () => {
    clearPolls();
    if (audioRef?.current && metadataHandlerRef.current) {
      audioRef.current.removeEventListener("loadedmetadata", metadataHandlerRef.current);
      metadataHandlerRef.current = null;
    }
  }, []);

  // Auto-switch to karaoke mode when queued with "Experiencia Karaoke Full"
  useEffect(() => {
    if (!karaokeReady || !song || karaokeReady.videoId !== song.video_id) return;
    setSepStatus("done");
    setKaraokeFile(karaokeReady.file);
    setMode("karaoke");
    if (semitones !== 0) {
      applyPitchForTrack(semitones, true, karaokeReady.file);
    } else {
      switchAudioSource(karaokeReady.file);
    }
    onKaraokeReadyConsumed?.();
  }, [karaokeReady, song?.video_id]);

  useEffect(() => {
    if (lyricsRef.current && !fullscreen && activeLine >= 0) {
      const activeEl = lyricsRef.current.querySelector(".lyric-active");
      if (activeEl) activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeLine, fullscreen]);

  const applyPitchForTrack = async (targetSemitones, useKaraoke, fallbackKaraokeFile = karaokeFile) => {
    if (!song) return;
    if (targetSemitones === 0) {
      const baseFile = useKaraoke && fallbackKaraokeFile ? fallbackKaraokeFile : song.filename;
      switchAudioSource(baseFile);
      return;
    }
    setPitchLoading(true);
    try {
      const res = await fetch(`${API}/pitch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_id: song.video_id,
          semitones: targetSemitones,
          use_karaoke: useKaraoke,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.filename) {
        switchAudioSource(data.filename);
      }
    } catch {}
    finally {
      setPitchLoading(false);
    }
  };

  const handleModeChange = async (newMode) => {
    if (newMode === mode || pitchLoading) return;
    if (newMode === "karaoke" && !karaokeFile) return;
    setMode(newMode);
    await applyPitchForTrack(semitones, newMode === "karaoke");
  };

  const handleSeparate = async () => {
    setSepStatus("processing");
    try {
      const res = await fetch(`${API}/separate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if ((data.status === "cached" || data.status === "done") && data.karaoke) {
        setSepStatus("done");
        setKaraokeFile(data.karaoke);
      } else if (data.status === "processing") {
        startPolling(song.video_id);
      } else {
        setSepStatus("error");
      }
    } catch {
      setSepStatus("error");
    }
  };

  const handleTranscribe = async () => {
    setTranscribeStatus("processing");
    try {
      const res = await fetch(`${API}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.status === "done" || data.lines?.length > 0) {
        setTranscribeStatus("done");
        onLyricsChange(data);
      } else if (data.status === "processing") {
        startTranscribePolling(song.video_id);
      } else {
        setTranscribeStatus("error");
      }
    } catch {
      setTranscribeStatus("error");
    }
  };

  const handlePitch = async (newSemitones) => {
    if (pitchLoading) return;
    setSemitones(newSemitones);
    await applyPitchForTrack(newSemitones, mode === "karaoke");
  };

  const getVisibleLines = () => {
    if (!lyrics?.lines?.length) return [];
    const start = Math.max(0, activeLine - 2);
    const end = Math.min(lyrics.lines.length - 1, activeLine + 4);
    return lyrics.lines.slice(start, end + 1).map((line, i) => ({
      ...line, relIndex: start + i - activeLine
    }));
  };

  if (!song) return null;
  const lyricsEmpty = !lyricsLoading && lyrics !== null && (!lyrics.lines || lyrics.lines.length === 0);

  return (
    <>
      {!fullscreen && (
        <div className="player-container">
          <div className="player-header">
            <div className="player-thumb">
              <img src={song.thumbnail} alt={song.title} />
              <div className="player-thumb-glow" />
            </div>
            <div className="player-meta">
              <h2 className="player-song-title">{song.parsed_title}</h2>
              <p className="player-artist">{song.parsed_artist}</p>
              <div className="player-badges">
                {lyrics?.source === "whisper" && <span className="badge badge-whisper">🤖 Generada por IA</span>}
                {lyrics?.synced && lyrics?.source !== "whisper" && <span className="badge badge-sync">🎵 Letra sincronizada</span>}
                {lyrics?.found && !lyrics?.synced && <span className="badge badge-plain">📄 Letra disponible</span>}
                {lyrics && !lyrics.found && <span className="badge badge-none">Sin letra</span>}
              </div>
            </div>
            <div className="sep-controls">
              {sepStatus === "idle" && <button className="sep-btn" onClick={handleSeparate}>🎤 Quitar voces</button>}
              {sepStatus === "processing" && (
                <div className="sep-processing">
                  <span className="spinner" /><span>Procesando con IA...</span><small>20-60 segundos</small>
                </div>
              )}
              {sepStatus === "done" && (
                <div className="mode-toggle">
                  <button className={`mode-btn ${mode === "original" ? "active" : ""}`} onClick={() => handleModeChange("original")}>🎵 Original</button>
                  <button className={`mode-btn ${mode === "karaoke" ? "active" : ""}`} onClick={() => handleModeChange("karaoke")}>🎤 Karaoke</button>
                </div>
              )}
              {sepStatus === "error" && (
                <button className="sep-btn" onClick={handleSeparate}>⚠️ Reintentar quitar voces</button>
              )}
            </div>
          </div>

          {/* Lyrics */}
          <div className="lyrics-stage" ref={lyricsRef}>
            {(lyricsLoading || lyrics === null) && (
              <div className="lyrics-loading"><span className="spinner large" /><p>Buscando letra...</p></div>
            )}
            {!lyricsLoading && lyrics?.lines?.length > 0 && (
              <div className="lyrics-lines">
                {lyrics.lines.map((line, i) => (
                  <div key={i} className={`lyric-line ${i === activeLine ? "lyric-active" : i < activeLine ? "lyric-past" : "lyric-future"} ${!line.text ? "lyric-empty" : ""}`}>
                    {line.text || "♪"}
                  </div>
                ))}
              </div>
            )}
            {lyricsEmpty && (
              <div className="lyrics-empty">
                <span>🎤</span>
                <p>No se encontró letra para esta canción</p>
                {transcribeStatus === "idle" && <button className="whisper-btn" onClick={handleTranscribe}>🤖 Generar con IA (Whisper)</button>}
                {transcribeStatus === "processing" && (
                  <div className="sep-processing">
                    <span className="spinner" /><span>Transcribiendo con Whisper...</span><small>1-2 minutos</small>
                  </div>
                )}
                {transcribeStatus === "error" && (
                  <>
                    <p className="sep-error">⚠️ Error al transcribir</p>
                    <button className="whisper-btn" onClick={handleTranscribe}>🔄 Reintentar con Whisper</button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="controls">
            <div className="progress-bar-wrap">
              <span className="time">{formatTime(currentTime)}</span>
              <input type="range" className="progress-bar" min={0} max={duration || 100} step={0.1} value={currentTime} onChange={e => onSeek(parseFloat(e.target.value))} />
              <span className="time">{formatTime(duration)}</span>
            </div>
            <div className="controls-row">
              <div className="volume-wrap">
                <span>🔈</span>
                <input type="range" className="volume-slider" min={0} max={1} step={0.01} value={volume} onChange={e => onVolume(parseFloat(e.target.value))} />
                <span>🔊</span>
              </div>
              <button className="play-btn" onClick={onTogglePlay}>{playing ? "⏸" : "▶"}</button>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <div className="pitch-controls">
                  <span className="pitch-label">🎼 Tono</span>
                  <button className="pitch-btn" onClick={() => handlePitch(semitones - 1)} disabled={semitones <= -6 || pitchLoading}>▼</button>
                  <span className="pitch-value">{semitones > 0 ? `+${semitones}` : semitones}</span>
                  <button className="pitch-btn" onClick={() => handlePitch(semitones + 1)} disabled={semitones >= 6 || pitchLoading}>▲</button>
                  {semitones !== 0 && <button className="pitch-reset" onClick={() => handlePitch(0)}>↺</button>}
                  {pitchLoading && <span className="spinner" />}
                </div>
                <button className="back-song-btn" onClick={() => { setFullscreen(true); onFullscreenChange?.(true); }}>⛶ Karaoke</button>
                <button className="back-song-btn tv-btn" onClick={() => {
                  if (window.electronAPI) window.electronAPI.openTV({
                    activeLine,
                    lines: lyrics?.lines || [],
                    song,
                    playing,
                    singerName,
                    nextSong: nextSong || null,
                    venueName: venueName || "",
                  });
                }}>📺 TV</button>
                <button className="back-song-btn" onClick={onBack}>🔍 Buscar</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {fullscreen && (
        <div className="karaoke-stage">
          <div className="karaoke-video-bg">
            <img src={song.thumbnail} alt="" className="karaoke-thumb-bg" />
            <div className="karaoke-overlay" />
          </div>
          <div className="karaoke-lyrics-center">
            {lyrics?.synced && lyrics.lines.length > 0 ? (
              <div className="karaoke-lines-wrap">
                {getVisibleLines().map((line, i) => (
                  <div key={i} className={`karaoke-line ${line.relIndex === 0 ? "karaoke-line-active" : line.relIndex < 0 ? "karaoke-line-past" : "karaoke-line-future"}`} style={{ "--dist": Math.abs(line.relIndex) }}>
                    {line.text || "♪"}
                  </div>
                ))}
              </div>
            ) : (
              <div className="karaoke-no-lyrics">🎤 Sin letra sincronizada</div>
            )}
          </div>
          <div className="karaoke-controls">
            <div className="karaoke-song-info">
              <span className="karaoke-title">{song.parsed_title}</span>
              <span className="karaoke-artist">{song.parsed_artist}</span>
            </div>
            <div className="karaoke-ctrl-center">
              <span className="karaoke-time">{formatTime(currentTime)}</span>
              <input type="range" className="progress-bar karaoke-progress" min={0} max={duration || 100} step={0.1} value={currentTime} onChange={e => onSeek(parseFloat(e.target.value))} />
              <span className="karaoke-time">{formatTime(duration)}</span>
              <button className="play-btn" onClick={onTogglePlay}>{playing ? "⏸" : "▶"}</button>
            </div>
            <div className="karaoke-ctrl-right">
              <div className="volume-wrap">
                <span>🔈</span>
                <input type="range" className="volume-slider" min={0} max={1} step={0.01} value={volume} onChange={e => onVolume(parseFloat(e.target.value))} />
                <span>🔊</span>
              </div>
              {sepStatus === "done" && (
                <div className="mode-toggle">
                  <button className={`mode-btn ${mode === "original" ? "active" : ""}`} onClick={() => handleModeChange("original")}>🎵</button>
                  <button className={`mode-btn ${mode === "karaoke" ? "active" : ""}`} onClick={() => handleModeChange("karaoke")}>🎤</button>
                </div>
              )}
              <button className="back-song-btn" onClick={() => { setFullscreen(false); onFullscreenChange?.(false); }}>✕ Salir</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
