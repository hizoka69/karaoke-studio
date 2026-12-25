import { useState, useEffect, useRef } from "react";
import Icon from "./Icons";

export default function TVDisplay() {
  const [state, setState] = useState(null);
  const [showNext, setShowNext] = useState(false);
  const wakeLockRef = useRef(null);

  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubSong = window.electronAPI.onSongData?.((songData) => setState(songData));
    const unsubSync = window.electronAPI.onSyncState?.((syncedState) => {
      setState((prev) => (prev ? { ...prev, ...syncedState } : syncedState));
    });
    const unsubMeta = window.electronAPI.onTVMeta?.((meta) => {
      setState((prev) => ({
        activeLine: prev?.activeLine ?? -1,
        activeWord: prev?.activeWord ?? -1,
        playing: prev?.playing ?? false,
        ...meta,
      }));
    });
    const unsubTick = window.electronAPI.onTVTick?.((tick) => {
      setState((prev) => {
        if (!prev) return tick;
        if (
          prev.activeLine === tick.activeLine &&
          prev.activeWord === tick.activeWord &&
          prev.playing === tick.playing
        ) {
          return prev;
        }
        return { ...prev, ...tick };
      });
    });

    // Signal main process that listeners are mounted so initial state arrives with zero race
    window.electronAPI.tvReady?.();

    return () => {
      unsubSong?.();
      unsubSync?.();
      unsubMeta?.();
      unsubTick?.();
    };
  }, []);

  // Browser Screen Wake Lock fallback (Electron also holds native powerSaveBlocker)
  useEffect(() => {
    let active = true;
    const acquireWakeLock = async () => {
      if (!active || !("wakeLock" in navigator)) return;
      try {
        if (wakeLockRef.current && !wakeLockRef.current.released) return;
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      } catch {}
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") acquireWakeLock();
    };

    acquireWakeLock();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, []);

  // Show next song notification when it changes
  useEffect(() => {
    if (!state?.nextSong) return;
    setShowNext(true);
    const timer = setTimeout(() => setShowNext(false), 6000);
    return () => clearTimeout(timer);
  }, [state?.nextSong?.video_id]);

  const { activeLine = -1, activeWord = -1, playing = false, lines, song, singerName, nextSong, venueName } = state || {};
  const watermarkText = venueName?.trim() || "KANTORA BY HIZOKA";

  const getVisibleLines = () => {
    if (!lines?.length) return [];
    const start = Math.max(0, activeLine - 1);
    const end = Math.min(lines.length - 1, activeLine + 3);
    return lines.slice(start, end + 1).map((line, i) => ({
      ...line,
      lineIndex: start + i,
      relIndex: start + i - activeLine,
    }));
  };

  const renderLineText = (line, isActive) => {
    if (!isActive || !line.words?.length) {
      return line.text || <Icon name="music" size={28} />;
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

  const announcement = singerName
    ? `${singerName} canta ${song?.parsed_title} de ${song?.parsed_artist}`
    : `${song?.parsed_title} — ${song?.parsed_artist}`;

  if (!state || !song) {
    return (
      <div className="tv-stage">
        <div className="tv-waiting">
          <div className="tv-logo">
            <img src="./logo.svg" alt="Kantora" className="tv-logo-svg" />
            <h1>{venueName?.trim() || "KANTORA"}</h1>
            <p>BY HIZOKA</p>
          </div>
          <p className="tv-waiting-text">Esperando canción...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="tv-stage">
      {song?.thumbnail && (
        <div className="tv-bg">
          <img src={song.thumbnail} alt="" className="karaoke-thumb-bg" />
          <div className="karaoke-overlay" />
        </div>
      )}

      <div className="tv-lyrics">
        {lines?.length > 0 ? (
          <div className="karaoke-lines-wrap tv-lines-wrap">
            {getVisibleLines().map((line) => (
              <div
                key={line.lineIndex}
                className={`karaoke-line tv-karaoke-line ${
                  line.relIndex === 0 ? "karaoke-line-active" :
                  line.relIndex < 0 ? "karaoke-line-past" : "karaoke-line-future"
                }`}
                style={{ "--dist": Math.abs(line.relIndex) }}
              >
                {renderLineText(line, line.relIndex === 0)}
              </div>
            ))}
          </div>
        ) : (
          <div className="karaoke-no-lyrics">
            <Icon name="mic" size={28} /> Sin letra sincronizada
          </div>
        )}
      </div>

      {/* Next song notification */}
      {showNext && nextSong && (
        <div className="tv-next-toast">
          <span className="tv-next-toast-label">A continuación</span>
          <span className="tv-next-toast-song">
            {nextSong.singer && (
              <>
                <Icon name="user" size={14} /> {nextSong.singer} —
              </>
            )}{" "}
            {nextSong.parsed_title || nextSong.title}
          </span>
        </div>
      )}

      <div className="tv-footer">
        <span className="tv-song-title">
          {announcement}
          {!playing && <span className="tv-paused-badge">PAUSADO</span>}
        </span>
        <span className="tv-watermark">{watermarkText}</span>
      </div>
    </div>
  );
}
