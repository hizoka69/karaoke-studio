import { useState, useEffect, useRef } from "react";
import { API } from "./api";
import Icon from "./Icons";

export default function Player({
  song, onBack, audioRef, vocalsAudioRef, playing, currentTime, duration, volume,
  vocalGuideVolume, onVocalGuideVolumeChange,
  lyrics, lyricsLoading, activeLine, activeWord, lyricsOffset, onLyricsOffsetChange,
  singerName, nextSong, venueName,
  onTogglePlay, onSeek, onVolume, onLyricsChange, formatTime, fullscreen, onFullscreenChange,
  karaokeReady, onKaraokeReadyConsumed,
}) {
  const lyricsRef = useRef(null);
  const pollRef = useRef(null);
  const transcribePollRef = useRef(null);
  const metadataHandlerRef = useRef(null);
  const vocalsMetadataHandlerRef = useRef(null);

  const [mode, setMode] = useState("original");
  const [sepStatus, setSepStatus] = useState("idle");
  const [karaokeFile, setKaraokeFile] = useState(null);
  const [vocalsFile, setVocalsFile] = useState(null);
  const [transcribeStatus, setTranscribeStatus] = useState("idle");
  const [transcribeError, setTranscribeError] = useState(null);
  const [savedLrcLyrics, setSavedLrcLyrics] = useState(null);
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

  const stopVocalGuideAudio = () => {
    const vAudio = vocalsAudioRef?.current;
    if (!vAudio) return;
    if (vocalsMetadataHandlerRef.current) {
      vAudio.removeEventListener("loadedmetadata", vocalsMetadataHandlerRef.current);
      vocalsMetadataHandlerRef.current = null;
    }
    vAudio.pause();
  };

  const loadVocalGuideTrack = (filename, targetGuideVol) => {
    const vAudio = vocalsAudioRef?.current;
    const mainAudio = audioRef?.current;
    if (!vAudio || !mainAudio || !filename) return;

    const newSrc = `${API}/audio/${encodeURIComponent(filename)}`;
    vAudio.volume = Math.max(0, Math.min(1, volume * targetGuideVol));

    if (vAudio.src === newSrc) {
      if (targetGuideVol <= 0) {
        vAudio.pause();
      } else {
        vAudio.currentTime = mainAudio.currentTime || 0;
        if (!mainAudio.paused) vAudio.play().catch(() => {});
      }
      return;
    }

    if (vocalsMetadataHandlerRef.current) {
      vAudio.removeEventListener("loadedmetadata", vocalsMetadataHandlerRef.current);
      vocalsMetadataHandlerRef.current = null;
    }

    const onLoaded = () => {
      vAudio.removeEventListener("loadedmetadata", onLoaded);
      vocalsMetadataHandlerRef.current = null;
      const t = mainAudio.currentTime || 0;
      if (t > 0) {
        vAudio.currentTime = isFinite(vAudio.duration) ? Math.min(t, vAudio.duration) : t;
      }
      vAudio.volume = Math.max(0, Math.min(1, volume * targetGuideVol));
      if (targetGuideVol > 0 && !mainAudio.paused) {
        vAudio.play().catch(() => {});
      }
    };

    vocalsMetadataHandlerRef.current = onLoaded;
    vAudio.addEventListener("loadedmetadata", onLoaded);
    vAudio.src = newSrc;
    vAudio.load();
  };

  const syncVocalGuideForCurrentState = async (
    targetMode,
    targetSemitones,
    targetGuideVol,
    overrideVocalsFile = vocalsFile
  ) => {
    if (targetMode !== "karaoke" || !overrideVocalsFile || targetGuideVol <= 0) {
      stopVocalGuideAudio();
      return;
    }

    if (targetSemitones === 0) {
      loadVocalGuideTrack(overrideVocalsFile, targetGuideVol);
      return;
    }

    try {
      const res = await fetch(`${API}/pitch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_id: song.video_id,
          semitones: targetSemitones,
          track: "vocals",
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.filename) {
        loadVocalGuideTrack(data.filename, targetGuideVol);
      }
    } catch {}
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

  const refreshSeparationStatus = async (videoId) => {
    try {
      const res = await fetch(`${API}/separate/status/${videoId}`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data.status === "done" && data.karaoke) {
        setSepStatus("done");
        setKaraokeFile(data.karaoke);
        if (data.vocals) setVocalsFile(data.vocals);
      } else if (data.status === "processing") {
        setSepStatus("processing");
        startPolling(videoId);
      }
      return data;
    } catch {
      return null;
    }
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
          if (data.vocals) setVocalsFile(data.vocals);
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
          // Whisper on CUDA may have auto-separated vocals — unlock Karaoke toggle for free
          refreshSeparationStatus(videoId);
        } else if (data.status === "error") {
          clearInterval(transcribePollRef.current);
          transcribePollRef.current = null;
          setTranscribeError(data.detail || null);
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
    stopVocalGuideAudio();
    setMode("original");
    setSepStatus("idle");
    setKaraokeFile(null);
    setVocalsFile(null);
    setTranscribeStatus("idle");
    setTranscribeError(null);
    setSavedLrcLyrics(null);
    setSemitones(0);
    setPitchLoading(false);
    onFullscreenChange?.(false);

    fetch(`${API}/separate/status/${song.video_id}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        if (data.status === "done" && data.karaoke) {
          setSepStatus("done");
          setKaraokeFile(data.karaoke);
          if (data.vocals) setVocalsFile(data.vocals);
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

  // Clean up audio listeners on unmount
  useEffect(() => () => {
    clearPolls();
    if (audioRef?.current && metadataHandlerRef.current) {
      audioRef.current.removeEventListener("loadedmetadata", metadataHandlerRef.current);
      metadataHandlerRef.current = null;
    }
    if (vocalsAudioRef?.current && vocalsMetadataHandlerRef.current) {
      vocalsAudioRef.current.removeEventListener("loadedmetadata", vocalsMetadataHandlerRef.current);
      vocalsMetadataHandlerRef.current = null;
    }
  }, []);

  // Auto-switch to karaoke mode when queued with "Experiencia Karaoke Full"
  useEffect(() => {
    if (!karaokeReady || !song || karaokeReady.videoId !== song.video_id) return;
    setSepStatus("done");
    setKaraokeFile(karaokeReady.file);
    if (karaokeReady.vocals) setVocalsFile(karaokeReady.vocals);
    setMode("karaoke");
    if (semitones !== 0) {
      applyPitchForTrack(semitones, true, karaokeReady.file, karaokeReady.vocals || vocalsFile);
    } else {
      switchAudioSource(karaokeReady.file);
      syncVocalGuideForCurrentState("karaoke", 0, vocalGuideVolume, karaokeReady.vocals || vocalsFile);
    }
    onKaraokeReadyConsumed?.();
  }, [karaokeReady, song?.video_id]);

  // Remember original LRCLIB synced lyrics so the user can toggle back after trying AI
  useEffect(() => {
    if (lyrics?.synced && lyrics?.source !== "whisper" && lyrics?.source !== "aligned") {
      setSavedLrcLyrics(lyrics);
    }
  }, [lyrics]);

  useEffect(() => {
    if (lyricsRef.current && !fullscreen && activeLine >= 0) {
      const activeEl = lyricsRef.current.querySelector(".lyric-active");
      if (activeEl) activeEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeLine, fullscreen]);

  const applyPitchForTrack = async (
    targetSemitones,
    useKaraoke,
    fallbackKaraokeFile = karaokeFile,
    fallbackVocalsFile = vocalsFile
  ) => {
    if (!song) return;
    const targetMode = useKaraoke ? "karaoke" : "original";

    if (targetSemitones === 0) {
      const baseFile = useKaraoke && fallbackKaraokeFile ? fallbackKaraokeFile : song.filename;
      switchAudioSource(baseFile);
      await syncVocalGuideForCurrentState(targetMode, 0, vocalGuideVolume, fallbackVocalsFile);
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
          track: targetMode,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.filename) {
        switchAudioSource(data.filename);
      }
      await syncVocalGuideForCurrentState(targetMode, targetSemitones, vocalGuideVolume, fallbackVocalsFile);
    } catch {}
    finally {
      setPitchLoading(false);
    }
  };

  const handleModeChange = async (newMode) => {
    if (newMode === mode || pitchLoading) return;
    if (newMode === "karaoke" && !karaokeFile) return;
    setMode(newMode);
    if (newMode === "original") {
      stopVocalGuideAudio();
    }
    await applyPitchForTrack(semitones, newMode === "karaoke");
  };

  const handleVocalGuideChange = async (val) => {
    onVocalGuideVolumeChange?.(val);
    await syncVocalGuideForCurrentState(mode, semitones, val);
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
        if (data.vocals) setVocalsFile(data.vocals);
      } else if (data.status === "processing") {
        startPolling(song.video_id);
      } else {
        setSepStatus("error");
      }
    } catch {
      setSepStatus("error");
    }
  };

  const handleTranscribe = async (force = false, plainLyrics = null) => {
    setTranscribeStatus("processing");
    try {
      const payload = { video_id: song.video_id, force };
      if (plainLyrics) payload.plain_lyrics = plainLyrics;
      const res = await fetch(`${API}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!force && !plainLyrics && (data.status === "done" || data.lines?.length > 0)) {
        setTranscribeStatus("done");
        onLyricsChange(data);
        refreshSeparationStatus(song.video_id);
      } else if (data.status === "processing") {
        startTranscribePolling(song.video_id);
      } else if (data.status === "done") {
        setTranscribeStatus("done");
        onLyricsChange(data);
        refreshSeparationStatus(song.video_id);
      } else {
        setTranscribeError(data.detail || null);
        setTranscribeStatus("error");
      }
    } catch (err) {
      setTranscribeError(err?.message || null);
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
      ...line,
      lineIndex: start + i,
      relIndex: start + i - activeLine,
    }));
  };

  const renderLineContent = (line, isActive) => {
    if (!isActive || !line.words?.length) {
      return line.text || <Icon name="music" size={18} />;
    }
    return line.words.map((w, idx) => {
      const cls =
        idx < activeWord ? "word-past" :
        idx === activeWord ? "word-active" : "word-future";
      return (
        <span key={idx} className={`karaoke-word ${cls}`}>
          {w.word}{idx < line.words.length - 1 ? " " : ""}
        </span>
      );
    });
  };

  if (!song) return null;
  const lyricsEmpty = !lyricsLoading && lyrics !== null && (!lyrics.lines || lyrics.lines.length === 0);
  const isLrcSynced = Boolean(
    lyrics?.synced && lyrics?.source !== "whisper" && lyrics?.source !== "aligned"
  );
  const officialText =
    lyrics?.plain_text?.trim() ||
    (lyrics?.lines || []).map((l) => l.text).filter(Boolean).join("\n") ||
    null;
  const canUpgradePlainLyrics = lyrics?.found && !lyrics?.synced && transcribeStatus !== "processing";
  const canUpgradeSyncedLyrics = isLrcSynced && transcribeStatus !== "processing";
  const canSwitchAlignedToWhisper =
    lyrics?.source === "aligned" && transcribeStatus !== "processing";
  const canRestoreLrcLyrics =
    Boolean(savedLrcLyrics) &&
    (lyrics?.source === "whisper" || lyrics?.source === "aligned") &&
    transcribeStatus !== "processing";
  const canImproveWhisperFromVocals =
    lyrics?.source === "whisper" &&
    lyrics?.audio_source !== "vocals" &&
    Boolean(vocalsFile) &&
    transcribeStatus !== "processing";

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
                {lyrics?.source === "aligned" && (
                  <span
                    className="badge badge-aligned"
                    title={lyrics.alignment_confidence ? `Confianza de alineación: ${Math.round(lyrics.alignment_confidence * 100)}%` : ""}
                  >
                    <Icon name="sparkles" size={12} /> Letra oficial alineada (IA)
                  </span>
                )}
                {lyrics?.source === "whisper" && (
                  <span className="badge badge-whisper">
                    <Icon name="bot" size={12} /> IA {lyrics?.model ? `(${lyrics.model}${lyrics?.audio_source === "vocals" ? " · voz aislada" : ""})` : lyrics?.audio_source === "vocals" ? "(voz aislada)" : ""}
                  </span>
                )}
                {isLrcSynced && (
                  <span className="badge badge-sync">
                    <Icon name="music" size={12} /> Letra sincronizada
                  </span>
                )}
                {lyrics?.found && !lyrics?.synced && (
                  <span className="badge badge-plain">
                    <Icon name="file-text" size={12} /> Letra sin sincronizar
                  </span>
                )}
                {lyrics && !lyrics.found && <span className="badge badge-none">Sin letra</span>}
                {canUpgradeSyncedLyrics && (
                  <>
                    <button
                      className="badge-action-btn"
                      title="Transcribir directamente el audio con faster-whisper palabra por palabra"
                      onClick={() => handleTranscribe(false, null)}
                    >
                      <Icon name="bot" size={12} /> Transcribir con IA
                    </button>
                    {officialText && (
                      <button
                        className="badge-action-btn badge-action-btn-subtle"
                        title="Mantener el texto oficial y agregar tiempos palabra por palabra con IA"
                        onClick={() => handleTranscribe(false, officialText)}
                      >
                        <Icon name="sparkles" size={12} /> Alinear palabra por palabra
                      </button>
                    )}
                  </>
                )}
                {canUpgradePlainLyrics && (
                  <>
                    <button
                      className="badge-action-btn"
                      onClick={() => handleTranscribe(false, officialText)}
                    >
                      <Icon name="sparkles" size={12} /> Alinear letra oficial con IA
                    </button>
                    <button
                      className="badge-action-btn badge-action-btn-subtle"
                      onClick={() => handleTranscribe(false, null)}
                    >
                      <Icon name="bot" size={12} /> Transcribir con IA
                    </button>
                  </>
                )}
                {canSwitchAlignedToWhisper && (
                  <button
                    className="badge-action-btn badge-action-btn-subtle"
                    title="Reemplazar por transcripción directa de faster-whisper"
                    onClick={() => handleTranscribe(false, null)}
                  >
                    <Icon name="bot" size={12} /> Transcribir con IA
                  </button>
                )}
                {canImproveWhisperFromVocals && (
                  <button className="badge-action-btn" onClick={() => handleTranscribe(true, null)}>
                    <Icon name="refresh" size={12} /> Mejorar con voz aislada
                  </button>
                )}
                {canRestoreLrcLyrics && (
                  <button
                    className="badge-action-btn badge-action-btn-subtle"
                    title="Volver a la letra sincronizada original de LRCLIB"
                    onClick={() => {
                      setTranscribeStatus("idle");
                      onLyricsChange(savedLrcLyrics);
                    }}
                  >
                    <Icon name="refresh" size={12} /> Volver a original
                  </button>
                )}
                {transcribeStatus === "error" && !lyricsEmpty && (
                  <button
                    className="badge-action-btn badge-action-btn-error"
                    onClick={() => handleTranscribe(true, null)}
                  >
                    <Icon name="alert" size={12} /> Error IA · Reintentar
                  </button>
                )}
                {transcribeStatus === "processing" && !lyricsEmpty && (
                  <span className="badge badge-whisper">
                    <Icon name="loader" size={12} spin /> Transcribiendo con IA...
                  </span>
                )}
              </div>
            </div>
            <div className="sep-controls">
              {sepStatus === "idle" && (
                <button className="sep-btn" onClick={handleSeparate}>
                  <Icon name="mic" size={15} /> Quitar voces
                </button>
              )}
              {sepStatus === "processing" && (
                <div className="sep-processing">
                  <span className="spinner" /><span>Procesando con IA...</span><small>20-60 segundos</small>
                </div>
              )}
              {sepStatus === "done" && (
                <>
                  <div className="mode-toggle">
                    <button className={`mode-btn ${mode === "original" ? "active" : ""}`} onClick={() => handleModeChange("original")}>
                      <Icon name="music" size={14} /> Original
                    </button>
                    <button className={`mode-btn ${mode === "karaoke" ? "active" : ""}`} onClick={() => handleModeChange("karaoke")}>
                      <Icon name="mic" size={14} /> Karaoke
                    </button>
                  </div>
                  {mode === "karaoke" && vocalsFile && (
                    <div className="vocals-guide">
                      <span className="vocals-label"><Icon name="audio-lines" size={14} /> Voz guía</span>
                      <input
                        type="range"
                        className="vocals-slider"
                        min={0}
                        max={1}
                        step={0.05}
                        value={vocalGuideVolume}
                        onChange={e => handleVocalGuideChange(parseFloat(e.target.value))}
                      />
                      <span className="vocals-value">{Math.round(vocalGuideVolume * 100)}%</span>
                    </div>
                  )}
                </>
              )}
              {sepStatus === "error" && (
                <button className="sep-btn" onClick={handleSeparate}>
                  <Icon name="alert" size={15} /> Reintentar quitar voces
                </button>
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
                    {renderLineContent(line, i === activeLine)}
                  </div>
                ))}
              </div>
            )}
            {lyricsEmpty && (
              <div className="lyrics-empty">
                <Icon name="mic" size={44} strokeWidth={1.6} />
                <p>No se encontró letra para esta canción</p>
                {transcribeStatus === "idle" && (
                  <button className="whisper-btn" onClick={() => handleTranscribe(false)}>
                    <Icon name="bot" size={16} /> Generar con IA (Whisper)
                  </button>
                )}
                {transcribeStatus === "processing" && (
                  <div className="sep-processing">
                    <span className="spinner" /><span>Transcribiendo con IA...</span><small>15-45 segundos (faster-whisper + voz aislada)</small>
                  </div>
                )}
                {transcribeStatus === "error" && (
                  <>
                    <p className="sep-error icon-row"><Icon name="alert" size={15} /> Error al transcribir</p>
                    {transcribeError && (
                      <p
                        className="settings-hint"
                        title={transcribeError}
                        style={{ maxWidth: "420px", textAlign: "center", opacity: 0.8 }}
                      >
                        {transcribeError.length > 140 ? `${transcribeError.slice(0, 140)}…` : transcribeError}
                      </p>
                    )}
                    <button className="whisper-btn" onClick={() => { setTranscribeError(null); handleTranscribe(true); }}>
                      <Icon name="refresh" size={15} /> Reintentar con Whisper
                    </button>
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
                <Icon name="volume-low" size={16} />
                <input type="range" className="volume-slider" min={0} max={1} step={0.01} value={volume} onChange={e => onVolume(parseFloat(e.target.value))} />
                <Icon name="volume-high" size={16} />
              </div>
              <button className="play-btn" onClick={onTogglePlay} aria-label={playing ? "Pausar" : "Reproducir"}>
                <Icon name={playing ? "pause" : "play"} size={22} />
              </button>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                {lyrics?.synced && (
                  <div className="offset-controls" title="Ajustar sincronización de letra">
                    <span className="pitch-label"><Icon name="timer" size={13} /> Sync</span>
                    <button className="pitch-btn" onClick={() => onLyricsOffsetChange?.(Number((lyricsOffset - 0.25).toFixed(2)))}>-</button>
                    <span className="offset-value">{lyricsOffset > 0 ? `+${lyricsOffset.toFixed(2)}s` : `${lyricsOffset.toFixed(2)}s`}</span>
                    <button className="pitch-btn" onClick={() => onLyricsOffsetChange?.(Number((lyricsOffset + 0.25).toFixed(2)))}>+</button>
                    {lyricsOffset !== 0 && (
                      <button className="pitch-reset" onClick={() => onLyricsOffsetChange?.(0)} title="Restablecer sync">
                        <Icon name="rotate-ccw" size={13} />
                      </button>
                    )}
                  </div>
                )}
                <div className="pitch-controls">
                  <span className="pitch-label"><Icon name="sliders" size={13} /> Tono</span>
                  <button className="pitch-btn" onClick={() => handlePitch(semitones - 1)} disabled={semitones <= -6 || pitchLoading} aria-label="Bajar tono">
                    <Icon name="chevron-down" size={14} />
                  </button>
                  <span className="pitch-value">{semitones > 0 ? `+${semitones}` : semitones}</span>
                  <button className="pitch-btn" onClick={() => handlePitch(semitones + 1)} disabled={semitones >= 6 || pitchLoading} aria-label="Subir tono">
                    <Icon name="chevron-up" size={14} />
                  </button>
                  {semitones !== 0 && (
                    <button className="pitch-reset" onClick={() => handlePitch(0)} title="Restablecer tono">
                      <Icon name="rotate-ccw" size={13} />
                    </button>
                  )}
                  {pitchLoading && <span className="spinner" />}
                </div>
                <button className="back-song-btn" onClick={() => onFullscreenChange?.(true)}>
                  <Icon name="maximize" size={14} /> Karaoke
                </button>
                <button className="back-song-btn tv-btn" onClick={() => {
                  if (window.electronAPI) window.electronAPI.openTV({
                    activeLine,
                    activeWord,
                    lines: lyrics?.lines || [],
                    song,
                    playing,
                    singerName,
                    nextSong: nextSong || null,
                    venueName: venueName || "",
                  });
                }}><Icon name="tv" size={14} /> TV</button>
                <button className="back-song-btn" onClick={onBack}>
                  <Icon name="search" size={14} /> Buscar
                </button>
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
              <div className="karaoke-lines-wrap tv-lines-wrap">
                {getVisibleLines().map((line) => (
                  <div key={line.lineIndex} className={`karaoke-line tv-karaoke-line ${line.relIndex === 0 ? "karaoke-line-active" : line.relIndex < 0 ? "karaoke-line-past" : "karaoke-line-future"}`} style={{ "--dist": Math.abs(line.relIndex) }}>
                    {renderLineContent(line, line.relIndex === 0)}
                  </div>
                ))}
              </div>
            ) : (
              <div className="karaoke-no-lyrics">
                <Icon name="mic" size={26} /> Sin letra sincronizada
              </div>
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
              <button className="play-btn" onClick={onTogglePlay} aria-label={playing ? "Pausar" : "Reproducir"}>
                <Icon name={playing ? "pause" : "play"} size={22} />
              </button>
            </div>
            <div className="karaoke-ctrl-right">
              <div className="volume-wrap">
                <Icon name="volume-low" size={16} />
                <input type="range" className="volume-slider" min={0} max={1} step={0.01} value={volume} onChange={e => onVolume(parseFloat(e.target.value))} />
                <Icon name="volume-high" size={16} />
              </div>
              {sepStatus === "done" && mode === "karaoke" && vocalsFile && (
                <div className="vocals-guide vocals-guide-compact" title="Volumen voz guía">
                  <span className="vocals-label"><Icon name="audio-lines" size={14} /></span>
                  <input
                    type="range"
                    className="vocals-slider"
                    min={0}
                    max={1}
                    step={0.05}
                    value={vocalGuideVolume}
                    onChange={e => handleVocalGuideChange(parseFloat(e.target.value))}
                  />
                  <span className="vocals-value">{Math.round(vocalGuideVolume * 100)}%</span>
                </div>
              )}
              {sepStatus === "done" && (
                <div className="mode-toggle">
                  <button className={`mode-btn ${mode === "original" ? "active" : ""}`} onClick={() => handleModeChange("original")} title="Original">
                    <Icon name="music" size={15} />
                  </button>
                  <button className={`mode-btn ${mode === "karaoke" ? "active" : ""}`} onClick={() => handleModeChange("karaoke")} title="Karaoke">
                    <Icon name="mic" size={15} />
                  </button>
                </div>
              )}
              <button className="back-song-btn" onClick={() => onFullscreenChange?.(false)}>
                <Icon name="x" size={14} /> Salir
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
