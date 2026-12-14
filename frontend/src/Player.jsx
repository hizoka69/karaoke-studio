import { useState, useEffect, useRef } from "react";

const API = "http://localhost:8765";

export default function Player({
  song, onBack, audioRef, playing, currentTime, duration, volume,
  lyrics, activeLine, singerName, onSingerNameChange,
  onTogglePlay, onSeek, onVolume, onLyricsChange, formatTime, onFullscreenChange
}) {
  const lyricsRef = useRef(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [mode, setMode] = useState("original");
  const [sepStatus, setSepStatus] = useState("idle");
  const [karaokeFile, setKaraokeFile] = useState(null);
  const pollRef = useRef(null);
  const [transcribeStatus, setTranscribeStatus] = useState("idle");
  const transcribePollRef = useRef(null);
  const [semitones, setSemitones] = useState(0);
  const [pitchLoading, setPitchLoading] = useState(false);
  const [addedToQueue, setAddedToQueue] = useState(false);
  const [loadingLyrics, setLoadingLyrics] = useState(false);

  useEffect(() => {
    if (!song) return;
    setMode("original");
    setSepStatus("idle");
    setKaraokeFile(null);
    setTranscribeStatus("idle");
    setSemitones(0);
    setAddedToQueue(false);
    setFullscreen(false);
  }, [song?.video_id]);

  useEffect(() => {
    if (lyricsRef.current && !fullscreen && activeLine >= 0) {
      const activeEl = lyricsRef.current.querySelector(".lyric-active");
      if (activeEl) activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeLine, fullscreen]);

  useEffect(() => {
    if (!audioRef?.current || !song) return;
    const wasPlaying = playing;
    const savedTime = currentTime;
    audioRef.current.src = mode === "karaoke" && karaokeFile
      ? `${API}/audio/${karaokeFile}`
      : `${API}/audio/${song.filename}`;
    audioRef.current.load();
    audioRef.current.currentTime = savedTime;
    if (wasPlaying) audioRef.current.play();
  }, [mode, karaokeFile]);

  const startPolling = (videoId) => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${API}/separate/status/${videoId}`);
        const data = await res.json();
        if (data.status === "done") { clearInterval(pollRef.current); setSepStatus("done"); setKaraokeFile(data.karaoke); }
        else if (data.status === "error") { clearInterval(pollRef.current); setSepStatus("error"); }
      } catch {}
    }, 3000);
  };

  const startTranscribePolling = (videoId) => {
    if (transcribePollRef.current) clearInterval(transcribePollRef.current);
    transcribePollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${API}/transcribe/status/${videoId}`);
        const data = await res.json();
        if (data.status === "done") { clearInterval(transcribePollRef.current); setTranscribeStatus("done"); onLyricsChange(data); }
        else if (data.status === "error") { clearInterval(transcribePollRef.current); setTranscribeStatus("error"); }
      } catch {}
    }, 4000);
  };

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (transcribePollRef.current) clearInterval(transcribePollRef.current);
  }, []);

  const handleSeparate = async () => {
    setSepStatus("processing");
    try {
      const res = await fetch(`${API}/separate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id }),
      });
      const data = await res.json();
      if (data.status === "cached" || data.status === "done") { setSepStatus("done"); setKaraokeFile(data.karaoke); }
      else if (data.status === "processing") startPolling(song.video_id);
    } catch { setSepStatus("error"); }
  };

  const handleTranscribe = async () => {
    setTranscribeStatus("processing");
    try {
      const res = await fetch(`${API}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id }),
      });
      const data = await res.json();
      if (data.status === "done") { setTranscribeStatus("done"); onLyricsChange(data); }
      else if (data.status === "processing") startTranscribePolling(song.video_id);
    } catch { setTranscribeStatus("error"); }
  };

  const handlePitch = async (newSemitones) => {
    if (pitchLoading) return;
    setSemitones(newSemitones);
    if (newSemitones === 0) {
      const wasPlaying = playing;
      const savedTime = currentTime;
      audioRef.current.src = mode === "karaoke" && karaokeFile
        ? `${API}/audio/${karaokeFile}`
        : `${API}/audio/${song.filename}`;
      audioRef.current.load();
      audioRef.current.currentTime = savedTime;
      if (wasPlaying) audioRef.current.play();
      return;
    }
    setPitchLoading(true);
    try {
      const res = await fetch(`${API}/pitch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id, semitones: newSemitones, use_karaoke: mode === "karaoke" }),
      });
      const data = await res.json();
      if (data.filename) {
        const wasPlaying = playing;
        const savedTime = currentTime;
        audioRef.current.src = `${API}/audio/${data.filename}`;
        audioRef.current.load();
        audioRef.current.currentTime = savedTime;
        if (wasPlaying) audioRef.current.play();
      }
    } catch {}
    finally { setPitchLoading(false); }
  };

  const handleAddToQueue = async () => {
    if (!singerName.trim()) return;
    try {
      await fetch(`${API}/queue/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...song, singer: singerName.trim() }),
      });
      setAddedToQueue(true);
      setTimeout(() => setAddedToQueue(false), 3000);
    } catch {}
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
  const lyricsEmpty = !loadingLyrics && (!lyrics?.lines || lyrics.lines.length === 0);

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
                  <button className={`mode-btn ${mode === "original" ? "active" : ""}`} onClick={() => setMode("original")}>🎵 Original</button>
                  <button className={`mode-btn ${mode === "karaoke" ? "active" : ""}`} onClick={() => setMode("karaoke")}>🎤 Karaoke</button>
                </div>
              )}
              {sepStatus === "error" && <span className="sep-error">⚠️ Error al procesar</span>}
            </div>
          </div>

          {/* Lyrics */}
          <div className="lyrics-stage" ref={lyricsRef}>
            {loadingLyrics && <div className="lyrics-loading"><span className="spinner large" /><p>Buscando letra...</p></div>}
            {!loadingLyrics && lyrics?.lines?.length > 0 && (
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
                {transcribeStatus === "error" && <p className="sep-error">⚠️ Error al transcribir</p>}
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
                  <button className={`mode-btn ${mode === "original" ? "active" : ""}`} onClick={() => setMode("original")}>🎵</button>
                  <button className={`mode-btn ${mode === "karaoke" ? "active" : ""}`} onClick={() => setMode("karaoke")}>🎤</button>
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