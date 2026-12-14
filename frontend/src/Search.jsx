import { useState, useEffect } from "react";
import { API } from "./api";
import Icon from "./Icons";

function cleanYoutubeTitle(raw) {
  return (raw || "")
    .replace(/[\(\[\{]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?\s*video|visualizer)|video\s*oficial|audio\s*oficial|clip\s*oficial|videoclip(?:\s*oficial)?|letra(?:\s*\/\s*lyrics)?|lyrics?(?:\s*video)?|con\s*letra|visualizer|hd|4k|hq|audio|video|mv)\s*[\)\]\}]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSongMeta(song, fromHistory = false) {
  let artist = (song.parsed_artist || song.channel || "").replace(/\s*-\s*topic$/i, "").trim();
  let title = song.parsed_title || song.title || "";

  if (!fromHistory && song.title) {
    const cleaned = cleanYoutubeTitle(song.title);
    const match = cleaned.match(/^(.+?)\s(?:--|-|–|—|\|)\s(.+?)$/);
    if (match) {
      artist = match[1].trim();
      title = cleanYoutubeTitle(match[2]);
    } else {
      title = cleaned;
    }
  }
  return { artist, title };
}

function SongMenu({ song, onClose }) {
  const [step, setStep] = useState(null); // null | "name" | "mode"
  const [singerName, setSingerName] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [menuError, setMenuError] = useState(null);

  const handleAddToQueue = async (withKaraoke = false) => {
    if (!singerName.trim() || adding) return;
    setAdding(true);
    setMenuError(null);
    try {
      const { artist: parsed_artist, title: parsed_title } = parseSongMeta(song, false);

      const downloadRes = await fetch(`${API}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id, title: song.title }),
      });
      if (!downloadRes.ok) {
        throw new Error("No se pudo descargar el audio");
      }
      const downloadData = await downloadRes.json();
      if (!downloadData?.filename) {
        throw new Error("Audio no disponible");
      }

      const queueRes = await fetch(`${API}/queue/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...song,
          parsed_artist,
          parsed_title,
          filename: downloadData.filename,
          singer: singerName.trim(),
          withKaraoke,
        }),
      });
      if (!queueRes.ok) {
        throw new Error("No se pudo agregar a la cola");
      }

      // 3. Start Demucs only if karaoke mode selected
      if (withKaraoke) {
        fetch(`${API}/separate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ video_id: song.video_id }),
        }).catch(() => {});
      }

      // 4. Check lyrics - transcribe if missing, or force-align if LRCLIB only has plain lyrics
      const durParam = song.duration ? `&duration=${encodeURIComponent(song.duration)}` : "";
      fetch(`${API}/lyrics?artist=${encodeURIComponent(parsed_artist)}&title=${encodeURIComponent(parsed_title)}&video_id=${encodeURIComponent(song.video_id)}${durParam}`)
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
          if (!data) return;
          if (!data.found || !data.synced) {
            const body = { video_id: song.video_id };
            if (data.found && !data.synced && data.plain_text) {
              body.plain_lyrics = data.plain_text;
            }
            fetch(`${API}/transcribe`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }).catch(() => {});
          }
        })
        .catch(() => {});

      setAdded(true);
      setTimeout(() => { setAdded(false); onClose(); }, 1500);
    } catch (err) {
      setMenuError(err.message || "Error al agregar a la cola");
    } finally {
      setAdding(false);
    }
  };

  if (added) return (
    <div className="song-menu">
      <p className="song-menu-added"><Icon name="check-circle" size={15} /> Agregado a la cola</p>
    </div>
  );

  if (step === "name") return (
    <div className="song-menu">
      <p className="song-menu-label">¿Nombre del cantante?</p>
      <input
        className="song-menu-input"
        placeholder="Nombre..."
        value={singerName}
        onChange={e => setSingerName(e.target.value)}
        autoFocus
        maxLength={30}
        onKeyDown={e => e.key === "Enter" && singerName.trim() && setStep("mode")}
      />
      <button className="song-menu-confirm icon-row" style={{ justifyContent: "center" }} onClick={() => singerName.trim() && setStep("mode")} disabled={!singerName.trim()}>
        Siguiente <Icon name="arrow-right" size={14} />
      </button>
      <button className="song-menu-back icon-row" style={{ justifyContent: "center" }} onClick={() => setStep(null)}>
        <Icon name="arrow-left" size={13} /> Volver
      </button>
    </div>
  );

  if (step === "mode") return (
    <div className="song-menu">
      <p className="song-menu-label">{adding ? "Descargando y agregando..." : "¿Cómo quieres cantar?"}</p>
      {menuError && <p className="sep-error icon-row" style={{ padding: "4px 6px" }}><Icon name="alert" size={14} /> {menuError}</p>}
      <button className="song-menu-mode-btn" onClick={() => handleAddToQueue(false)} disabled={adding}>
        <span className="mode-icon"><Icon name="music" size={20} /></span>
        <div>
          <p className="mode-title">Cantar normal</p>
          <p className="mode-desc">Con la voz original de la canción</p>
        </div>
      </button>
      <button className="song-menu-mode-btn mode-karaoke" onClick={() => handleAddToQueue(true)} disabled={adding}>
        <span className="mode-icon" style={{ color: "var(--accent2)" }}><Icon name="mic" size={20} /></span>
        <div>
          <p className="mode-title">Experiencia Karaoke Full</p>
          <p className="mode-desc">Sin voces — IA quita los vocales</p>
        </div>
      </button>
      <button className="song-menu-back icon-row" style={{ justifyContent: "center" }} onClick={() => setStep("name")} disabled={adding}>
        <Icon name="arrow-left" size={13} /> Volver
      </button>
    </div>
  );

  return (
    <div className="song-menu">
      <button className="song-menu-item" onClick={() => setStep("name")}>
        <Icon name="list-music" size={15} /> Agregar a cola
      </button>
      <button className="song-menu-item song-menu-close" onClick={onClose}>
        <Icon name="x" size={14} /> Cerrar
      </button>
    </div>
  );
}

export default function Search({ onSongSelect, savedQuery, savedResults, onQueryChange, onResultsChange }) {
  const [query, setQuery] = useState(savedQuery || "");
  const [results, setResults] = useState(savedResults || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [downloading, setDownloading] = useState(null);
  const [history, setHistory] = useState([]);

  const showHistory = results.length === 0 && !query.trim();

  useEffect(() => {
    let active = true;
    let retryTimer = null;

    const fetchHistory = (retries = 5) => {
      fetch(`${API}/history/get`)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          if (active) setHistory(data.history || []);
        })
        .catch(() => {
          if (active && retries > 0) {
            retryTimer = setTimeout(() => fetchHistory(retries - 1), 2000);
          }
        });
    };

    fetchHistory();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError(null);
    setResults([]);
    onResultsChange([]);

    try {
      const res = await fetch(`${API}/search?q=${encodeURIComponent(query)}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Error HTTP ${res.status}`);
      }
      const data = await res.json();
      const songs = data.results || [];
      setResults(songs);
      onResultsChange(songs);
    } catch (err) {
      setError("No se pudo conectar al servidor o falló la búsqueda. ¿Está corriendo el backend?");
    } finally {
      setLoading(false);
    }
  };

  const handleQueryChange = (val) => {
    setQuery(val);
    onQueryChange(val);
    if (val === "") { setResults([]); onResultsChange([]); }
  };

  const handleSelect = async (song, fromHistory = false) => {
    setDownloading(song.video_id);
    setError(null);
    try {
      const res = await fetch(`${API}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id, title: song.title || song.parsed_title || "unknown" }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || "No se pudo descargar el audio.");
      }
      const data = await res.json();
      if (!data?.filename) {
        throw new Error("El servidor no devolvió el archivo de audio.");
      }

      const { artist, title } = parseSongMeta(song, fromHistory);
      const songData = { ...song, filename: data.filename, parsed_artist: artist, parsed_title: title };

      fetch(`${API}/history/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(songData),
      }).catch(() => {});

      onSongSelect(songData);
    } catch (err) {
      setError(`Error al descargar la canción: ${err.message || "intenta nuevamente."}`);
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="search-container">
      <div className="search-hero">
        <h1 className="search-title">¿Qué vas a cantar hoy?</h1>
        <p className="search-subtitle">Busca cualquier canción, descárgala y canta</p>

        <form onSubmit={handleSearch} className="search-form">
          <div className="search-input-wrap">
            <span className="search-icon"><Icon name="search" size={18} /></span>
            <input
              type="text"
              className="search-input"
              placeholder="Artista, canción, álbum..."
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              autoFocus
            />
            <button type="submit" className="search-btn" disabled={loading}>
              {loading ? <span className="spinner" /> : "Buscar"}
            </button>
          </div>
        </form>
      </div>

      {error && <div className="error-msg">{error}</div>}

      {/* Guia de inicio */}
      {showHistory && history.length === 0 && (
        <div className="guide-container">
          <div className="guide-step">
            <span className="guide-num">1</span>
            <div className="guide-text">
              <strong>Busca una canción</strong>
              <p>Escribe el nombre del artista o canción en el buscador y presiona Enter</p>
            </div>
          </div>
          <div className="guide-step">
            <span className="guide-num">2</span>
            <div className="guide-text">
              <strong>Selecciona y descarga</strong>
              <p>Haz clic en el resultado que quieras — se descarga automáticamente en segundos</p>
            </div>
          </div>
          <div className="guide-step">
            <span className="guide-num">3</span>
            <div className="guide-text">
              <strong>Canta con la letra</strong>
              <p>La letra aparece sincronizada. Activa el modo Karaoke para verla en pantalla completa</p>
            </div>
          </div>
          <div className="guide-step">
            <span className="guide-num">4</span>
            <div className="guide-text">
              <strong>Quita las voces con IA</strong>
              <p>Presiona "Quitar voces" para que la IA elimine los vocales y puedas cantar encima</p>
            </div>
          </div>
          <div className="guide-tip">
            <Icon name="lightbulb" size={16} /> Tip: Las canciones que abras quedarán en tu historial para abrirlas rápido la próxima vez
          </div>
        </div>
      )}

      {/* Historial */}
      {showHistory && history.length > 0 && (
        <div className="history-section">
          <div className="history-header">
            <h2 className="history-title"><Icon name="clock" size={18} /> Canciones recientes</h2>
          </div>
          <div className="results-grid">
            {history.map((song) => (
              <div
                key={song.video_id}
                className={`song-card ${downloading === song.video_id ? "loading" : ""}`}
                onClick={() => !downloading && handleSelect(song, true)}
              >
                <div className="song-thumb">
                  <img src={song.thumbnail} alt={song.title} loading="lazy" />
                  <div className="song-thumb-overlay">
                    {downloading === song.video_id ? (
                      <div className="download-progress"><span className="spinner large" /><span>Cargando...</span></div>
                    ) : (
                      <span className="play-icon"><Icon name="play" size={34} /></span>
                    )}
                  </div>
                  <span className="history-badge"><Icon name="check" size={11} strokeWidth={3} /></span>
                </div>
                <div className="song-info">
                  <p className="song-title">{song.parsed_title || song.title}</p>
                  <p className="song-channel">{song.parsed_artist || song.channel}</p>
                  <p className="song-duration">{song.duration_str}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Resultados */}
      {results.length > 0 && (
        <div className="results-grid">
          {results.map((song) => (
            <div key={song.video_id} className="song-card-wrap">
              <div
                className={`song-card ${downloading === song.video_id ? "loading" : ""}`}
                onClick={() => !downloading && handleSelect(song)}
              >
                <div className="song-thumb">
                  <img src={song.thumbnail} alt={song.title} loading="lazy" />
                  <div className="song-thumb-overlay">
                    {downloading === song.video_id ? (
                      <div className="download-progress"><span className="spinner large" /><span>Descargando...</span></div>
                    ) : (
                      <span className="play-icon"><Icon name="play" size={34} /></span>
                    )}
                  </div>
                </div>
                <div className="song-info">
                  <p className="song-title">{song.title}</p>
                  <p className="song-channel">{song.channel}</p>
                  <p className="song-duration">{song.duration_str}</p>
                </div>
              </div>
              <button
                className="song-menu-btn"
                aria-label="Opciones de canción"
                onClick={e => { e.stopPropagation(); setOpenMenuId(openMenuId === song.video_id ? null : song.video_id); }}
              ><Icon name="more" size={16} /></button>
              {openMenuId === song.video_id && (
                <SongMenu song={song} onClose={() => setOpenMenuId(null)} />
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && results.length === 0 && query && !showHistory && (
        <div className="no-results">
          <div style={{ marginBottom: "12px", color: "var(--text-dim)" }}><Icon name="music" size={44} strokeWidth={1.6} /></div>
          <p>No se encontraron resultados para "{query}"</p>
        </div>
      )}

      {/* Tips cuando no hay nada que mostrar */}
      {!loading && results.length === 0 && !query.trim() && history.length === 0 && (
        <div className="tips-panel">
          <h3 className="tips-title">¿Cómo usar Karaoke Studio?</h3>
          <div className="tips-grid">
            <div className="tip-card">
              <span className="tip-icon"><Icon name="search" size={22} /></span>
              <p className="tip-head">Busca cualquier canción</p>
              <p className="tip-body">Escribe el nombre del artista o canción y presiona Buscar</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon"><Icon name="download" size={22} /></span>
              <p className="tip-head">Se descarga automático</p>
              <p className="tip-body">La primera vez tarda ~10 segundos. Las siguientes veces carga al instante</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon"><Icon name="music" size={22} /></span>
              <p className="tip-head">Letra sincronizada</p>
              <p className="tip-body">La letra se ilumina al ritmo de la música automáticamente</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon"><Icon name="mic" size={22} /></span>
              <p className="tip-head">Quita las voces con IA</p>
              <p className="tip-body">Presiona "Quitar voces" y la IA elimina la voz en ~30 segundos</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon"><Icon name="maximize" size={22} /></span>
              <p className="tip-head">Modo Karaoke</p>
              <p className="tip-body">Presiona el botón Karaoke para ver la letra en pantalla completa</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon"><Icon name="bot" size={22} /></span>
              <p className="tip-head">¿Sin letra? La IA la genera</p>
              <p className="tip-body">Si no hay letra disponible, Whisper la transcribe escuchando el audio</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
