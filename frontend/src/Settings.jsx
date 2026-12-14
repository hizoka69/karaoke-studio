import { useState, useEffect } from "react";

const API = "http://localhost:8765";

const DEFAULTS = {
  accentColor: "cyan",
  fontSize: "normal",
  windowMode: "windowed",
  venueName: "",
  countdownSeconds: 10,
};

const COLORS = {
  cyan:   { label: "Cyan",   accent: "#00d4ff", accent2: "#ff2d78" },
  red:    { label: "Rojo",   accent: "#ff4444", accent2: "#ff8800" },
  green:  { label: "Verde",  accent: "#00ff88", accent2: "#00cc66" },
  gold:   { label: "Dorado", accent: "#ffd700", accent2: "#ff8c00" },
  purple: { label: "Morado", accent: "#a855f7", accent2: "#ec4899" },
};

const FONT_SIZES = {
  small:  { label: "Pequeño", size: "14px" },
  normal: { label: "Normal",  size: "16px" },
  large:  { label: "Grande",  size: "19px" },
  xlarge: { label: "Muy grande", size: "22px" },
};

function applySettings(settings) {
  const color = COLORS[settings.accentColor] || COLORS.cyan;
  document.documentElement.style.setProperty("--accent", color.accent);
  document.documentElement.style.setProperty("--accent2", color.accent2);
  document.documentElement.style.setProperty("--glow", color.accent + "40");
  // Font size via CSS variable
  const size = FONT_SIZES[settings.fontSize]?.size || "16px";
  document.documentElement.style.setProperty("--font-size-base", size);
  document.documentElement.style.fontSize = size;
}

export function loadSettings() {
  try {
    const saved = sessionStorage.getItem("karaoke_settings");
    if (saved) return { ...DEFAULTS, ...JSON.parse(saved) };
    // Try to load from backend
    return DEFAULTS;
  } catch { return DEFAULTS; }
}

export function saveSettings(settings) {
  try {
    sessionStorage.setItem("karaoke_settings", JSON.stringify(settings));
  } catch {}
  // Save to backend
  fetch(`${API}/settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  }).catch(() => {});
  applySettings(settings);
}

export async function loadSettingsFromBackend() {
  try {
    const res = await fetch(`${API}/settings`);
    const data = await res.json();
    const settings = { ...DEFAULTS, ...data };
    sessionStorage.setItem("karaoke_settings", JSON.stringify(settings));
    applySettings(settings);
    return settings;
  } catch {
    return loadSettings();
  }
}

export default function Settings({ onClose, onSettingsChange }) {
  const [settings, setSettings] = useState(loadSettings());
  const [cacheInfo, setCacheInfo] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [cleared, setCleared] = useState(false);

  useEffect(() => {
    applySettings(settings);
    fetchCacheInfo();
  }, []);

  const fetchCacheInfo = async () => {
    try {
      const res = await fetch(`${API}/cached`);
      const data = await res.json();
      const count = data.songs?.length || 0;
      setCacheInfo({ count });
    } catch {}
  };

  const update = (key, value) => {
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    saveSettings(newSettings);
    onSettingsChange?.(newSettings);

    // Apply window mode via Electron
    if (key === "windowMode" && window.electronAPI?.setWindowMode) {
      window.electronAPI.setWindowMode(value);
    }
  };

  const handleClearCache = async () => {
    setClearing(true);
    try {
      await fetch(`${API}/cache/clear`, { method: "DELETE" });
      setCleared(true);
      fetchCacheInfo();
      setTimeout(() => setCleared(false), 2000);
    } catch {}
    setClearing(false);
  };

  return (
    <div className="settings-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="settings-panel">
        <div className="settings-header">
          <h2 className="settings-title">⚙️ Ajustes</h2>
          <button className="settings-close" onClick={onClose}>✕</button>
        </div>

        <div className="settings-body">

          {/* Apariencia */}
          <div className="settings-section">
            <h3 className="settings-section-title">🎨 Apariencia</h3>

            <div className="settings-item">
              <label className="settings-label">Color de acento</label>
              <div className="color-options">
                {Object.entries(COLORS).map(([key, val]) => (
                  <button
                    key={key}
                    className={`color-btn ${settings.accentColor === key ? "active" : ""}`}
                    style={{ "--color": val.accent }}
                    onClick={() => update("accentColor", key)}
                    title={val.label}
                  >
                    <span className="color-dot" />
                    <span className="color-label">{val.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-item">
              <label className="settings-label">Tamaño de fuente</label>
              <div className="option-row">
                {Object.entries(FONT_SIZES).map(([key, val]) => (
                  <button
                    key={key}
                    className={`option-btn ${settings.fontSize === key ? "active" : ""}`}
                    onClick={() => update("fontSize", key)}
                  >
                    {val.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Bar */}
          <div className="settings-section">
            <h3 className="settings-section-title">🍺 Bar</h3>

            <div className="settings-item">
              <label className="settings-label">Nombre del local</label>
              <input
                className="settings-input"
                placeholder="Ej: Bar El Karaoke"
                value={settings.venueName}
                onChange={e => update("venueName", e.target.value)}
                maxLength={40}
              />
              <p className="settings-hint">Aparece en la pantalla TV</p>
            </div>

            <div className="settings-item">
              <label className="settings-label">Cuenta regresiva entre canciones</label>
              <div className="option-row">
                {[5, 10, 15, 20].map(sec => (
                  <button
                    key={sec}
                    className={`option-btn ${settings.countdownSeconds === sec ? "active" : ""}`}
                    onClick={() => update("countdownSeconds", sec)}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Sistema */}
          <div className="settings-section">
            <h3 className="settings-section-title">💾 Sistema</h3>

            <div className="settings-item">
              <label className="settings-label">Caché de audio</label>
              <div className="cache-row">
                <span className="cache-info">
                  {cacheInfo ? `${cacheInfo.count} archivos en caché` : "Cargando..."}
                </span>
                <button
                  className={`cache-clear-btn ${cleared ? "cleared" : ""}`}
                  onClick={handleClearCache}
                  disabled={clearing}
                >
                  {cleared ? "✅ Limpiado" : clearing ? "Limpiando..." : "🗑️ Limpiar caché"}
                </button>
              </div>
              <p className="settings-hint">Elimina los archivos de audio descargados. Las canciones se volverán a descargar cuando las abras.</p>
            </div>
          </div>

          {/* Tutorial */}
          <div className="settings-section">
            <h3 className="settings-section-title">📖 Tutorial</h3>
            <div className="tutorial-list">
              {[
                { icon: "🔍", title: "Buscar canciones", desc: "Escribe el nombre del artista o canción en el buscador y presiona Enter. Aparecerán resultados de YouTube." },
                { icon: "▶", title: "Reproducir", desc: "Haz clic en cualquier resultado para descargarlo y abrirlo. La primera vez tarda unos segundos." },
                { icon: "🎤", title: "Quitar voces con IA", desc: "En el player presiona 'Quitar voces'. Demucs procesa el audio en ~30 segundos y elimina los vocales." },
                { icon: "🤖", title: "Generar letra con IA", desc: "Si la canción no tiene letra, presiona 'Generar con IA (Whisper)'. Transcribe el audio en 1-2 minutos." },
                { icon: "⛶", title: "Modo Karaoke", desc: "Presiona el botón Karaoke para ver la letra en pantalla completa con el thumbnail de fondo." },
                { icon: "📺", title: "Proyectar en TV", desc: "Presiona el botón TV para abrir la letra en el segundo monitor o TV conectada." },
                { icon: "📋", title: "Cola de canciones", desc: "Usa los ⋯ en cada resultado para agregar canciones a la cola. El barman las va poniendo en orden." },
                { icon: "🎼", title: "Ajustar tono", desc: "Usa los botones ▼ ▲ del Tono para subir o bajar hasta 6 semitonos sin perder calidad." },
                { icon: "⚙️", title: "Ajustes", desc: "Cambia el color de la app, tamaño de letra, modo de pantalla y nombre del local desde aquí." },
              ].map((step, i) => (
                <div key={i} className="tutorial-step">
                  <span className="tutorial-icon">{step.icon}</span>
                  <div>
                    <p className="tutorial-title">{step.title}</p>
                    <p className="tutorial-desc">{step.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Créditos */}
          <div className="settings-section">
            <h3 className="settings-section-title">Créditos</h3>
            <div className="credits-box">
              <img src="./logo.jpg" alt="Karaoke Studio" className="credits-logo-img" onError={e => { e.target.style.display='none'; }} />
              <h2 className="credits-appname">Karaoke Studio</h2>
              <p className="credits-tagline">by Hizoka</p>
              <div className="credits-divider" />
              <p className="credits-author">Diseñado y desarrollado por</p>
              <p className="credits-name">Joaquín  Alonso Hernández Castro</p>
              <div className="credits-divider" />
              <div className="credits-tech">
                <span>Electron</span>
                <span>React</span>
                <span>FastAPI</span>
                <span>Demucs</span>
                <span>Whisper</span>
              </div>
              <p className="credits-year">© 2026 — Todos los derechos reservados</p>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}