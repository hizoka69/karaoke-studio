import { useState, useEffect } from "react";

const API = "http://localhost:8765";



function SongMenu({ song, onClose }) {
  const [step, setStep] = useState(null); // null | "queue"
  const [singerName, setSingerName] = useState("");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);

  const handleAddToQueue = async (withKaraoke = false) => {
    if (!singerName.trim()) return;
    setAdding(true);
    try {
      // 1+2. Download + parse artist/title from YouTube title
      let parsed_artist = song.channel || "";
      let parsed_title = song.title || "";
      const match = (song.title || "").match(/^(.+?)\s[-–]\s(.+?)(?:\s[\(\[].+)?$/);
      if (match) { parsed_artist = match[1].trim(); parsed_title = match[2].trim(); }

      // Add to queue with parsed data and filename
      const downloadData = await fetch(`${API}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id, title: song.title }),
      }).then(r => r.json()).catch(() => ({ filename: song.video_id + ".mp3" }));

      await fetch(`${API}/queue/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...song,
          parsed_artist,
          parsed_title,
          filename: downloadData.filename || song.video_id + ".mp3",
          singer: singerName.trim(),
          withKaraoke,
        }),
      });

      // 3. Start Demucs only if karaoke mode selected
      if (withKaraoke) {
        fetch(`${API}/separate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ video_id: song.video_id }),
        }).catch(() => {});
      }

      // 4. Check lyrics - only run Whisper if no lyrics found
      fetch(`${API}/lyrics?artist=${encodeURIComponent(song.channel || "")}&title=${encodeURIComponent(song.title || "")}&video_id=${song.video_id}`)
        .then(r => r.json())
        .then(data => {
          if (!data.found || (!data.synced && !data.lines?.length)) {
            fetch(`${API}/transcribe`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ video_id: song.video_id }),
            }).catch(() => {});
          }
        }).catch(() => {});

      setAdded(true);
      setTimeout(() => { setAdded(false); onClose(); }, 1500);
    } catch {}
    setAdding(false);
  };

  if (added) return (
    <div className="song-menu">
      <p className="song-menu-added">✅ Agregado a la cola</p>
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
        onKeyDown={e => e.key === "Enter" && setStep("mode")}
      />
      <button className="song-menu-confirm" onClick={() => singerName.trim() && setStep("mode")} disabled={!singerName.trim()}>
        Siguiente →
      </button>
      <button className="song-menu-back" onClick={() => setStep(null)}>← Volver</button>
    </div>
  );

  if (step === "mode") return (
    <div className="song-menu">
      <p className="song-menu-label">¿Cómo quieres cantar?</p>
      <button className="song-menu-mode-btn" onClick={() => handleAddToQueue(false)}>
        <span className="mode-icon">🎵</span>
        <div>
          <p className="mode-title">Cantar normal</p>
          <p className="mode-desc">Con la voz original de la canción</p>
        </div>
      </button>
      <button className="song-menu-mode-btn mode-karaoke" onClick={() => handleAddToQueue(true)}>
        <span className="mode-icon">🎤</span>
        <div>
          <p className="mode-title">Experiencia Karaoke Full</p>
          <p className="mode-desc">Sin voces — IA quita los vocales</p>
        </div>
      </button>
      <button className="song-menu-back" onClick={() => setStep("name")}>← Volver</button>
    </div>
  );

  return (
    <div className="song-menu">
      <button className="song-menu-item" onClick={() => setStep("name")}>📋 Agregar a cola</button>
      <button className="song-menu-item song-menu-close" onClick={onClose}>✕ Cerrar</button>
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
    const fetchHistory = (retries = 5) => {
      fetch(`${API}/history/get`)
        .then((r) => r.json())
        .then((data) => setHistory(data.history || []))
        .catch(() => {
          if (retries > 0) setTimeout(() => fetchHistory(retries - 1), 2000)
        });
    }
    fetchHistory();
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
      const data = await res.json();
      const songs = data.results || [];
      setResults(songs);
      onResultsChange(songs);

    } catch (err) {
      setError("No se pudo conectar al servidor. ¿Está corriendo el backend?");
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
    try {
      // Always try to download (backend returns cached if exists)
      const res = await fetch(`${API}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: song.video_id, title: song.title || song.parsed_title || "unknown" }),
      });
      const data = await res.json();

      let artist = song.parsed_artist || song.channel;
      let title = song.parsed_title || song.title;

      if (!fromHistory) {
        const match = song.title.match(/^(.+?)\s[-–]\s(.+?)(?:\s[\(\[].+)?$/);
        if (match) { artist = match[1].trim(); title = match[2].trim(); }
      }

      const songData = { ...song, filename: data.filename, parsed_artist: artist, parsed_title: title };

      await fetch(`${API}/history/add`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(songData),
      });

      onSongSelect(songData);
    } catch (err) {
      setError("Error al descargar la canción.");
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
            <span className="search-icon">🔍</span>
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
              <strong>Busca una cancion</strong>
              <p>Escribe el nombre del artista o cancion en el buscador y presiona Enter</p>
            </div>
          </div>
          <div className="guide-step">
            <span className="guide-num">2</span>
            <div className="guide-text">
              <strong>Selecciona y descarga</strong>
              <p>Haz clic en el resultado que quieras — se descarga automaticamente en segundos</p>
            </div>
          </div>
          <div className="guide-step">
            <span className="guide-num">3</span>
            <div className="guide-text">
              <strong>Canta con la letra</strong>
              <p>La letra aparece sincronizada. Activa el modo Karaoke para verla en pantalla completa con el video de fondo</p>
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
            💡 Tip: Las canciones que abras quedaran en tu historial para abrirlas rapido la proxima vez
          </div>
        </div>
      )}

      {/* Historial */}
      {showHistory && history.length > 0 && (
        <div className="history-section">
          <div className="history-header">
            <h2 className="history-title">🕐 Canciones recientes</h2>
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
                      <span className="play-icon">▶</span>
                    )}
                  </div>
                  <span className="history-badge">✓</span>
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
                      <span className="play-icon">▶</span>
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
                onClick={e => { e.stopPropagation(); setOpenMenuId(openMenuId === song.video_id ? null : song.video_id); }}
              >⋯</button>
              {openMenuId === song.video_id && (
                <SongMenu song={song} onClose={() => setOpenMenuId(null)} />
              )}
            </div>
          ))}
        </div>
      )}

      {!loading && results.length === 0 && query && !showHistory && (
        <div className="no-results"><span>🎵</span><p>No se encontraron resultados para "{query}"</p></div>
      )}

      {/* Tips cuando no hay nada que mostrar */}
      {!loading && results.length === 0 && !query.trim() && history.length === 0 && (
        <div className="tips-panel">
          <h3 className="tips-title">¿Cómo usar Karaoke Studio?</h3>
          <div className="tips-grid">
            <div className="tip-card">
              <span className="tip-icon">🔍</span>
              <p className="tip-head">Busca cualquier canción</p>
              <p className="tip-body">Escribe el nombre del artista o canción y presiona Buscar</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon">⬇️</span>
              <p className="tip-head">Se descarga automático</p>
              <p className="tip-body">La primera vez tarda ~10 segundos. Las siguientes veces carga al instante</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon">🎵</span>
              <p className="tip-head">Letra sincronizada</p>
              <p className="tip-body">La letra se ilumina al ritmo de la música automáticamente</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon">🎤</span>
              <p className="tip-head">Quita las voces con IA</p>
              <p className="tip-body">Presiona "Quitar voces" y la IA elimina la voz en ~30 segundos</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon">⛶</span>
              <p className="tip-head">Modo Karaoke</p>
              <p className="tip-body">Presiona el botón Karaoke para ver la letra sobre el video en pantalla completa</p>
            </div>
            <div className="tip-card">
              <span className="tip-icon">🤖</span>
              <p className="tip-head">Sin letra? La IA la genera</p>
              <p className="tip-body">Si no hay letra disponible, Whisper la transcribe escuchando el audio</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}