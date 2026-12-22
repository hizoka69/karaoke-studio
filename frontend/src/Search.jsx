import { useState, useEffect, useMemo } from "react";
import { API } from "./api";
import Icon from "./Icons";

const TRENDING_REGIONS = [
  { id: "cl", label: "Chile" },
  { id: "mx", label: "México" },
  { id: "ar", label: "Argentina" },
  { id: "us", label: "EE. UU." },
  { id: "global", label: "Global" },
];

function loadSavedTrendingRegion() {
  try {
    const saved = localStorage.getItem("kantora_trending_region");
    if (saved && TRENDING_REGIONS.some((r) => r.id === saved)) return saved;
  } catch {}
  return "cl";
}

function cleanYoutubeTitle(raw) {
  return (raw || "")
    .replace(/[\(\[\{]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?\s*video|visualizer)|video\s*oficial|audio\s*oficial|clip\s*oficial|videoclip(?:\s*oficial)?|letra(?:\s*\/\s*lyrics)?|lyrics?(?:\s*video)?|con\s*letra|visualizer|hd|4k|hq|audio|video|mv)\s*[\)\]\}]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatViews(count) {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000) {
    const val = (count / 1_000_000).toFixed(1).replace(/\.0$/, "");
    return `${val}M vistas`;
  }
  if (count >= 1_000) {
    const val = count >= 100_000 ? Math.round(count / 1_000) : (count / 1_000).toFixed(1).replace(/\.0$/, "");
    return `${val}K vistas`;
  }
  return `${count} vistas`;
}

function normalizeText(str) {
  return (str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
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

export default function Search({
  onSongSelect,
  savedQuery,
  savedResults,
  savedArtists,
  savedArtistState,
  onQueryChange,
  onResultsChange,
  onArtistsChange,
  onArtistStateChange,
}) {
  const [query, setQuery] = useState(savedQuery || "");
  const [results, setResults] = useState(savedResults || []);
  const [artists, setArtists] = useState(savedArtists || []);
  const [artistView, setArtistView] = useState(savedArtistState || null);
  const [artistLoading, setArtistLoading] = useState(false);
  const [albumLoading, setAlbumLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(
    Boolean((savedResults && savedResults.length) || (savedArtists && savedArtists.length))
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [downloading, setDownloading] = useState(null);
  const [history, setHistory] = useState([]);
  const [trendingRegion, setTrendingRegion] = useState(loadSavedTrendingRegion);
  const [trendingSongs, setTrendingSongs] = useState([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingError, setTrendingError] = useState(false);
  const [trendingNonce, setTrendingNonce] = useState(0);
  const [brokenAvatars, setBrokenAvatars] = useState({});

  const updateArtistView = (nextOrUpdater) => {
    setArtistView((prev) => {
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      onArtistStateChange?.(next);
      return next;
    });
  };

  const showHistory = !artistView && results.length === 0 && artists.length === 0 && !query.trim();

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

  useEffect(() => {
    let active = true;
    let retryTimer = null;
    const isRefresh = trendingNonce > 0;
    setTrendingLoading(true);
    setTrendingError(false);

    const fetchTrending = (retries = 4) => {
      fetch(
        `${API}/trending?region=${encodeURIComponent(trendingRegion)}&limit=12${isRefresh ? "&refresh=true" : ""}`
      )
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          if (!active) return;
          setTrendingSongs(data.songs || []);
          setTrendingLoading(false);
          setTrendingError(false);
        })
        .catch(() => {
          if (!active) return;
          if (retries > 0) {
            retryTimer = setTimeout(() => fetchTrending(retries - 1), 2200);
          } else {
            setTrendingLoading(false);
            setTrendingError(true);
          }
        });
    };

    fetchTrending();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [trendingRegion, trendingNonce]);

  const handleSelectTrendingRegion = (regionId) => {
    if (regionId === trendingRegion) return;
    setTrendingRegion(regionId);
    setTrendingNonce(0);
    setTrendingSongs([]);
    try {
      localStorage.setItem("kantora_trending_region", regionId);
    } catch {}
  };

  const runSearch = async (searchText) => {
    const trimmed = (searchText || "").trim();
    if (!trimmed) return;

    setQuery(trimmed);
    onQueryChange?.(trimmed);
    setLoading(true);
    setError(null);
    setOpenMenuId(null);
    setHasSearched(true);
    updateArtistView(null);
    setResults([]);
    setArtists([]);
    onResultsChange?.([]);
    onArtistsChange?.([]);

    try {
      const res = await fetch(`${API}/search?q=${encodeURIComponent(trimmed)}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Error HTTP ${res.status}`);
      }
      const data = await res.json();
      const songs = data.results || [];
      const foundArtists = data.artists || [];
      setResults(songs);
      setArtists(foundArtists);
      onResultsChange?.(songs);
      onArtistsChange?.(foundArtists);
    } catch (err) {
      setError("No se pudo conectar al servidor o falló la búsqueda. ¿Está corriendo el backend?");
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    runSearch(query);
  };

  const handleQueryChange = (val) => {
    setQuery(val);
    onQueryChange?.(val);
    if (val === "") {
      setHasSearched(false);
      setResults([]);
      setArtists([]);
      updateArtistView(null);
      onResultsChange?.([]);
      onArtistsChange?.([]);
    }
  };

  const handleOpenArtist = async (artistSeed) => {
    if (!artistSeed?.channel_url || artistLoading) return;
    setError(null);
    setOpenMenuId(null);
    setArtistLoading(true);

    const initialArtist = {
      name: artistSeed.name || artistSeed.channel || "Artista",
      handle: artistSeed.handle || "",
      channel_url: artistSeed.channel_url,
      thumbnail: artistSeed.thumbnail || "",
      subscribers_str: artistSeed.subscribers_str || "",
    };

    updateArtistView({
      artist: initialArtist,
      songs: [],
      releases: [],
      tab: "songs",
      sort: "popular",
      filter: "",
      selectedAlbum: null,
    });

    try {
      const params = new URLSearchParams({
        channel_url: artistSeed.channel_url,
        name: initialArtist.name,
      });
      const res = await fetch(`${API}/artist/catalog?${params.toString()}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Error HTTP ${res.status}`);
      }
      const data = await res.json();
      const songs = data.songs || [];
      const releases = data.releases || [];
      const mergedArtist = {
        name: data.artist?.name || initialArtist.name,
        handle: data.artist?.handle || initialArtist.handle,
        channel_url: data.artist?.channel_url || initialArtist.channel_url,
        thumbnail: data.artist?.thumbnail || initialArtist.thumbnail,
        subscribers_str: data.artist?.subscribers_str || initialArtist.subscribers_str,
      };
      const hasViews = songs.some((s) => (s.view_count || 0) > 0);

      updateArtistView({
        artist: mergedArtist,
        songs,
        releases,
        tab: songs.length === 0 && releases.length > 0 ? "releases" : "songs",
        sort: hasViews ? "popular" : "recent",
        filter: "",
        selectedAlbum: null,
      });
    } catch (err) {
      setError(`No se pudo cargar el repertorio de ${initialArtist.name}: ${err.message || "intenta nuevamente."}`);
      updateArtistView(null);
    } finally {
      setArtistLoading(false);
    }
  };

  const handleOpenAlbum = async (release) => {
    if (!release?.url || albumLoading || !artistView) return;
    setError(null);
    setOpenMenuId(null);
    setAlbumLoading(true);

    updateArtistView((prev) =>
      prev
        ? {
            ...prev,
            selectedAlbum: {
              title: release.title,
              thumbnail: release.thumbnail || "",
              songs: [],
            },
          }
        : prev
    );

    try {
      const params = new URLSearchParams({
        playlist_url: release.url,
        artist: artistView.artist.name || "",
      });
      const res = await fetch(`${API}/artist/album?${params.toString()}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `Error HTTP ${res.status}`);
      }
      const data = await res.json();
      updateArtistView((prev) =>
        prev
          ? {
              ...prev,
              selectedAlbum: {
                title: data.title || release.title,
                thumbnail: data.thumbnail || release.thumbnail || "",
                songs: data.songs || [],
              },
            }
          : prev
      );
    } catch (err) {
      setError(`No se pudo cargar el álbum "${release.title}": ${err.message || "intenta nuevamente."}`);
      updateArtistView((prev) => (prev ? { ...prev, selectedAlbum: null } : prev));
    } finally {
      setAlbumLoading(false);
    }
  };

  const handleCloseArtist = () => {
    setOpenMenuId(null);
    setError(null);
    updateArtistView(null);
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

  const filteredArtistSongs = useMemo(() => {
    if (!artistView?.songs) return [];
    const filterNorm = normalizeText(artistView.filter.trim());
    let list = artistView.songs;
    if (filterNorm) {
      list = list.filter((s) => normalizeText(s.title).includes(filterNorm));
    }
    if (artistView.sort === "popular") {
      return [...list].sort((a, b) => (b.view_count || 0) - (a.view_count || 0));
    }
    return list;
  }, [artistView?.songs, artistView?.filter, artistView?.sort]);

  const markAvatarBroken = (key) => {
    setBrokenAvatars((prev) => ({ ...prev, [key]: true }));
  };

  const renderSongCard = (song, { showViews = false, allowArtistClick = true, showRank = false } = {}) => {
    const canOpenChannel =
      allowArtistClick &&
      Boolean(song.channel_url) &&
      (!artistView || artistView.artist.channel_url !== song.channel_url);
    const viewsText = showViews ? formatViews(song.view_count) : "";

    return (
      <div key={song.video_id} className="song-card-wrap">
        <div
          className={`song-card ${downloading === song.video_id ? "loading" : ""}`}
          onClick={() => !downloading && handleSelect(song)}
        >
          <div className="song-thumb">
            <img src={song.thumbnail} alt={song.title} loading="lazy" />
            {showRank && song.rank && (
              <span className={`chart-rank-badge ${song.rank <= 3 ? "top3" : ""}`}>
                #{song.rank}
              </span>
            )}
            <div className="song-thumb-overlay">
              {downloading === song.video_id ? (
                <div className="download-progress">
                  <span className="spinner large" />
                  <span>Descargando...</span>
                </div>
              ) : (
                <span className="play-icon"><Icon name="play" size={34} /></span>
              )}
            </div>
          </div>
          <div className="song-info">
            <p className="song-title">{song.title}</p>
            {canOpenChannel ? (
              <button
                type="button"
                className="song-channel song-channel-link"
                title={`Ver repertorio de ${song.channel}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenArtist({ name: song.channel, channel_url: song.channel_url });
                }}
              >
                {song.channel}
              </button>
            ) : (
              <p className="song-channel">{song.channel}</p>
            )}
            <div className="song-meta-row">
              <span className="song-duration">{song.duration_str}</span>
              {viewsText && <span className="song-views">{viewsText}</span>}
            </div>
          </div>
        </div>
        <button
          className="song-menu-btn"
          aria-label="Opciones de canción"
          onClick={(e) => {
            e.stopPropagation();
            setOpenMenuId(openMenuId === song.video_id ? null : song.video_id);
          }}
        >
          <Icon name="more" size={16} />
        </button>
        {openMenuId === song.video_id && (
          <SongMenu song={song} onClose={() => setOpenMenuId(null)} />
        )}
      </div>
    );
  };

  return (
    <div className="search-container">
      <div className="search-hero">
        <h1 className="search-title">¿Qué vas a cantar hoy?</h1>
        <p className="search-subtitle">Busca cualquier artista o canción, descárgala y canta</p>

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

      {/* Vista de repertorio de artista */}
      {artistView && (
        <div className="artist-view">
          <div className="artist-view-topbar">
            <button type="button" className="artist-back-btn" onClick={handleCloseArtist}>
              <Icon name="arrow-left" size={15} />
              <span>{results.length > 0 || artists.length > 0 ? "Volver a resultados" : "Volver al inicio"}</span>
            </button>
          </div>

          <div className="artist-banner">
            <div className="artist-banner-avatar">
              {artistView.artist.thumbnail && !brokenAvatars[artistView.artist.channel_url] ? (
                <img
                  src={artistView.artist.thumbnail}
                  alt={artistView.artist.name}
                  onError={() => markAvatarBroken(artistView.artist.channel_url)}
                />
              ) : (
                <Icon name="user" size={34} />
              )}
            </div>
            <div className="artist-banner-info">
              <span className="artist-pill">
                <Icon name="mic" size={12} /> Perfil de artista
              </span>
              <h2 className="artist-banner-name">{artistView.artist.name}</h2>
              <div className="artist-banner-meta">
                {artistView.artist.handle && <span>{artistView.artist.handle}</span>}
                {artistView.artist.subscribers_str && (
                  <span>{artistView.artist.subscribers_str} suscriptores</span>
                )}
                {!artistLoading && (
                  <span>
                    {artistView.songs.length} {artistView.songs.length === 1 ? "canción" : "canciones"}
                    {artistView.releases.length > 0
                      ? ` · ${artistView.releases.length} ${artistView.releases.length === 1 ? "álbum/sencillo" : "álbumes y sencillos"}`
                      : ""}
                  </span>
                )}
              </div>
            </div>
          </div>

          {artistLoading ? (
            <div className="artist-loading">
              <span className="spinner large" />
              <p>Cargando repertorio de {artistView.artist.name}...</p>
            </div>
          ) : artistView.selectedAlbum ? (
            <div className="album-detail-view">
              <div className="album-detail-header">
                <button
                  type="button"
                  className="artist-subback-btn"
                  onClick={() =>
                    updateArtistView((prev) => (prev ? { ...prev, selectedAlbum: null } : prev))
                  }
                >
                  <Icon name="arrow-left" size={14} /> Álbumes y sencillos
                </button>
                <div className="album-detail-meta">
                  <div className="album-detail-cover">
                    {artistView.selectedAlbum.thumbnail ? (
                      <img src={artistView.selectedAlbum.thumbnail} alt={artistView.selectedAlbum.title} />
                    ) : (
                      <Icon name="disc" size={26} />
                    )}
                  </div>
                  <div>
                    <h3 className="album-detail-title">{artistView.selectedAlbum.title}</h3>
                    {!albumLoading && (
                      <p className="album-detail-count">
                        {artistView.selectedAlbum.songs.length}{" "}
                        {artistView.selectedAlbum.songs.length === 1 ? "canción" : "canciones"}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {albumLoading ? (
                <div className="artist-loading">
                  <span className="spinner large" />
                  <p>Cargando canciones del álbum...</p>
                </div>
              ) : artistView.selectedAlbum.songs.length > 0 ? (
                <div className="results-grid">
                  {artistView.selectedAlbum.songs.map((song) =>
                    renderSongCard(song, { showViews: false, allowArtistClick: false })
                  )}
                </div>
              ) : (
                <div className="no-results">
                  <div style={{ marginBottom: "12px", color: "var(--text-dim)" }}>
                    <Icon name="disc" size={40} strokeWidth={1.6} />
                  </div>
                  <p>No se encontraron canciones reproducibles en este álbum.</p>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="artist-controls">
                <div className="artist-tabs">
                  <button
                    type="button"
                    className={`artist-tab ${artistView.tab === "songs" ? "active" : ""}`}
                    onClick={() =>
                      updateArtistView((prev) => (prev ? { ...prev, tab: "songs" } : prev))
                    }
                  >
                    <Icon name="music" size={14} />
                    <span>Canciones ({artistView.songs.length})</span>
                  </button>
                  {artistView.releases.length > 0 && (
                    <button
                      type="button"
                      className={`artist-tab ${artistView.tab === "releases" ? "active" : ""}`}
                      onClick={() =>
                        updateArtistView((prev) => (prev ? { ...prev, tab: "releases" } : prev))
                      }
                    >
                      <Icon name="disc" size={14} />
                      <span>Álbumes y sencillos ({artistView.releases.length})</span>
                    </button>
                  )}
                </div>

                {artistView.tab === "songs" && artistView.songs.length > 1 && (
                  <div className="artist-sort">
                    <button
                      type="button"
                      className={`artist-sort-btn ${artistView.sort === "popular" ? "active" : ""}`}
                      onClick={() =>
                        updateArtistView((prev) => (prev ? { ...prev, sort: "popular" } : prev))
                      }
                    >
                      <Icon name="trending-up" size={13} /> Populares
                    </button>
                    <button
                      type="button"
                      className={`artist-sort-btn ${artistView.sort === "recent" ? "active" : ""}`}
                      onClick={() =>
                        updateArtistView((prev) => (prev ? { ...prev, sort: "recent" } : prev))
                      }
                    >
                      <Icon name="clock" size={13} /> Recientes
                    </button>
                  </div>
                )}
              </div>

              {artistView.tab === "songs" ? (
                <>
                  {artistView.songs.length > 0 && (
                    <div className="artist-filter-wrap">
                      <Icon name="search" size={15} />
                      <input
                        type="text"
                        className="artist-filter-input"
                        placeholder={`Filtrar canciones de ${artistView.artist.name}...`}
                        value={artistView.filter}
                        onChange={(e) =>
                          updateArtistView((prev) => (prev ? { ...prev, filter: e.target.value } : prev))
                        }
                      />
                      {artistView.filter && (
                        <button
                          type="button"
                          className="artist-filter-clear"
                          aria-label="Limpiar filtro"
                          onClick={() =>
                            updateArtistView((prev) => (prev ? { ...prev, filter: "" } : prev))
                          }
                        >
                          <Icon name="x" size={14} />
                        </button>
                      )}
                    </div>
                  )}

                  {filteredArtistSongs.length > 0 ? (
                    <div className="results-grid">
                      {filteredArtistSongs.map((song) =>
                        renderSongCard(song, { showViews: true, allowArtistClick: false })
                      )}
                    </div>
                  ) : (
                    <div className="no-results">
                      <div style={{ marginBottom: "12px", color: "var(--text-dim)" }}>
                        <Icon name="music" size={40} strokeWidth={1.6} />
                      </div>
                      <p>
                        {artistView.filter.trim()
                          ? `No apareció "${artistView.filter.trim()}" en el canal principal de ${artistView.artist.name}`
                          : `No se encontraron canciones en el canal de ${artistView.artist.name}`}
                      </p>
                    </div>
                  )}

                  {artistView.filter.trim() && (
                    <div className="artist-yt-fallback">
                      <button
                        type="button"
                        className="artist-yt-fallback-btn"
                        onClick={() => runSearch(`${artistView.artist.name} ${artistView.filter.trim()}`)}
                      >
                        <Icon name="search" size={14} />
                        <span>
                          Buscar &ldquo;{artistView.filter.trim()}&rdquo; de {artistView.artist.name} en todo YouTube (incluye colaboraciones y sesiones)
                        </span>
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="albums-grid">
                  {artistView.releases.map((release) => (
                    <button
                      key={release.playlist_id || release.url}
                      type="button"
                      className="album-card"
                      onClick={() => handleOpenAlbum(release)}
                    >
                      <div className="album-cover">
                        {release.thumbnail ? (
                          <img src={release.thumbnail} alt={release.title} loading="lazy" />
                        ) : (
                          <div className="album-cover-placeholder">
                            <Icon name="disc" size={34} strokeWidth={1.6} />
                          </div>
                        )}
                      </div>
                      <div className="album-info">
                        <p className="album-title">{release.title}</p>
                        <span className="album-cta">
                          Ver canciones <Icon name="chevron-right" size={13} />
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Guia de inicio (solo si no hay historial ni tendencias cargadas) */}
      {showHistory && history.length === 0 && !trendingLoading && trendingSongs.length === 0 && (
        <div className="guide-container">
          <div className="guide-step">
            <span className="guide-num">1</span>
            <div className="guide-text">
              <strong>Busca un artista o canción</strong>
              <p>Escribe el nombre del cantante o tema en el buscador y presiona Enter</p>
            </div>
          </div>
          <div className="guide-step">
            <span className="guide-num">2</span>
            <div className="guide-text">
              <strong>Explora su repertorio o elige directo</strong>
              <p>Haz clic en el perfil del artista para ver sus canciones y álbumes, o abre cualquier canción al instante</p>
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

      {/* Tendencias de YouTube para cantar */}
      {showHistory && (
        <div className="trending-section">
          <div className="trending-header">
            <div className="trending-title-wrap">
              <h2 className="history-title">
                <Icon name="trending-up" size={18} /> En tendencia en YouTube
              </h2>
              <span className="trending-sub">Lo más escuchado para cantar hoy</span>
            </div>
            <div className="trending-controls">
              <div className="trending-regions" role="tablist" aria-label="País del chart">
                {TRENDING_REGIONS.map((reg) => (
                  <button
                    key={reg.id}
                    type="button"
                    role="tab"
                    aria-selected={trendingRegion === reg.id}
                    className={`trending-region-btn ${trendingRegion === reg.id ? "active" : ""}`}
                    onClick={() => handleSelectTrendingRegion(reg.id)}
                  >
                    {reg.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="trending-refresh-btn"
                title="Actualizar tendencias"
                disabled={trendingLoading}
                onClick={() => setTrendingNonce((n) => n + 1)}
              >
                <Icon name="refresh" size={14} spin={trendingLoading} />
              </button>
            </div>
          </div>

          {trendingLoading && trendingSongs.length === 0 ? (
            <div className="results-grid">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div key={idx} className="song-card-skeleton" aria-hidden="true">
                  <div className="skeleton-thumb" />
                  <div className="skeleton-body">
                    <div className="skeleton-line long" />
                    <div className="skeleton-line short" />
                  </div>
                </div>
              ))}
            </div>
          ) : trendingSongs.length > 0 ? (
            <div className="results-grid">
              {trendingSongs.map((song) =>
                renderSongCard(song, { showViews: true, allowArtistClick: true, showRank: true })
              )}
            </div>
          ) : trendingError ? (
            <div className="trending-empty">
              <span>No se pudieron cargar las tendencias en este momento.</span>
              <button
                type="button"
                className="artist-subback-btn"
                onClick={() => setTrendingNonce((n) => n + 1)}
              >
                <Icon name="refresh" size={13} /> Reintentar
              </button>
            </div>
          ) : null}
        </div>
      )}

      {/* Perfiles de artistas detectados */}
      {!artistView && artists.length > 0 && (
        <div className="artists-section">
          <p className="search-section-label">
            <Icon name="user" size={14} />
            <span>{artists.length === 1 ? "Perfil de artista" : "Perfiles de artistas"}</span>
          </p>
          <div className={`artists-grid ${artists.length === 1 ? "single" : ""}`}>
            {artists.map((artist) => {
              const avatarKey = artist.channel_id || artist.channel_url;
              return (
                <button
                  key={avatarKey}
                  type="button"
                  className="artist-card"
                  onClick={() => handleOpenArtist(artist)}
                >
                  <div className="artist-avatar">
                    {artist.thumbnail && !brokenAvatars[avatarKey] ? (
                      <img
                        src={artist.thumbnail}
                        alt={artist.name}
                        loading="lazy"
                        onError={() => markAvatarBroken(avatarKey)}
                      />
                    ) : (
                      <Icon name="user" size={28} />
                    )}
                  </div>
                  <div className="artist-card-info">
                    <span className="artist-card-badge">Artista</span>
                    <p className="artist-card-name">{artist.name}</p>
                    <p className="artist-card-meta">
                      {[artist.handle, artist.subscribers_str ? `${artist.subscribers_str} suscriptores` : ""]
                        .filter(Boolean)
                        .join(" · ") || "Ver canciones y álbumes"}
                    </p>
                  </div>
                  <span className="artist-card-cta">
                    Ver repertorio <Icon name="chevron-right" size={16} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Resultados de canciones */}
      {!artistView && results.length > 0 && (
        <div className="songs-results-section">
          {artists.length > 0 && (
            <p className="search-section-label">
              <Icon name="music" size={14} />
              <span>Canciones</span>
            </p>
          )}
          <div className="results-grid">
            {results.map((song) => renderSongCard(song, { showViews: false, allowArtistClick: true }))}
          </div>
        </div>
      )}

      {!artistView && !loading && hasSearched && results.length === 0 && artists.length === 0 && query.trim() && (
        <div className="no-results">
          <div style={{ marginBottom: "12px", color: "var(--text-dim)" }}><Icon name="music" size={44} strokeWidth={1.6} /></div>
          <p>No se encontraron resultados para "{query}"</p>
        </div>
      )}

      {/* Tips cuando no hay nada que mostrar */}
      {!artistView && !loading && results.length === 0 && artists.length === 0 && !query.trim() && history.length === 0 && (
        <div className="tips-panel">
          <h3 className="tips-title">¿Cómo usar Kantora?</h3>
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
