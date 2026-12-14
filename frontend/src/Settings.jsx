import { useState, useEffect } from "react";
import { API } from "./api";

const DEFAULTS = {
  accentColor: "cyan",
  fontSize: "normal",
  windowMode: "windowed",
  venueName: "",
  countdownSeconds: 10,
  whisperModel: "medium",
  whisperLanguage: "auto",
};

const WHISPER_MODELS = {
  small:            { label: "Small", desc: "Más rápido · menos RAM/VRAM" },
  medium:           { label: "Medium", desc: "Equilibrado (recomendado)" },
  "large-v3-turbo": { label: "Large v3 Turbo", desc: "Máxima precisión en español" },
};

const WHISPER_LANGUAGES = {
  auto: "Automático",
  es:   "Español",
  en:   "Inglés",
  pt:   "Portugués",
  ja:   "Japonés",
  ko:   "Coreano",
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

const WINDOW_MODES = {
  windowed:   { label: "Ventana" },
  maximized:  { label: "Maximizada" },
  fullscreen: { label: "Pantalla completa" },
  kiosk:      { label: "Kiosco" },
};

function applySettings(settings) {
  const color = COLORS[settings.accentColor] || COLORS.cyan;
  document.documentElement.style.setProperty("--accent", color.accent);
  document.documentElement.style.setProperty("--accent2", color.accent2);
  document.documentElement.style.setProperty("--glow", color.accent + "40");
  const size = FONT_SIZES[settings.fontSize]?.size || "16px";
  document.documentElement.style.setProperty("--font-size-base", size);
  document.documentElement.style.fontSize = size;
}

export function loadSettings() {
  try {
    const saved = localStorage.getItem("karaoke_settings");
    if (saved) return { ...DEFAULTS, ...JSON.parse(saved) };
    return DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem("karaoke_settings", JSON.stringify(settings));
  } catch {}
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
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const settings = { ...DEFAULTS, ...data };
    try {
      localStorage.setItem("karaoke_settings", JSON.stringify(settings));
    } catch {}
    applySettings(settings);
    return settings;
  } catch {
    const fallback = loadSettings();
    applySettings(fallback);
    return fallback;
  }
}

export default function Settings({ onClose, onSettingsChange }) {
  const [settings, setSettings] = useState(loadSettings());
  const [cacheInfo, setCacheInfo] = useState(null);
  const [systemInfo, setSystemInfo] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [clearStatus, setClearStatus] = useState(null); // null | "ok" | "error"
  const [updatingYtDlp, setUpdatingYtDlp] = useState(false);
  const [ytDlpStatus, setYtDlpStatus] = useState(null); // null | { ok, text }
  const [appVersion, setAppVersion] = useState("1.0.0");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState(null);

  const isElectron = Boolean(window.electronAPI?.setWindowMode);

  useEffect(() => {
    applySettings(settings);
    fetchCacheInfo();
    fetchSystemInfo();
    window.electronAPI?.getAppVersion?.().then(v => { if (v) setAppVersion(v); }).catch(() => {});
  }, []);

  const handleCheckUpdates = async () => {
    if (!window.electronAPI?.checkForUpdates || checkingUpdate) return;
    setCheckingUpdate(true);
    setUpdateResult(null);
    try {
      const res = await window.electronAPI.checkForUpdates();
      setUpdateResult(res);
    } catch {
      setUpdateResult({ ok: false, error: "No se pudo consultar GitHub" });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const fetchCacheInfo = async () => {
    try {
      const res = await fetch(`${API}/cached`);
      if (!res.ok) return;
      const data = await res.json();
      const count = data.songs?.length || 0;
      setCacheInfo({ count });
    } catch {}
  };

  const fetchSystemInfo = async () => {
    try {
      const res = await fetch(`${API}/system/info`);
      if (!res.ok) return;
      setSystemInfo(await res.json());
    } catch {}
  };

  const handleUpdateYtDlp = async () => {
    if (!window.electronAPI?.updateYtDlp || updatingYtDlp) return;
    setUpdatingYtDlp(true);
    setYtDlpStatus(null);
    try {
      const res = await window.electronAPI.updateYtDlp();
      if (res?.ok) {
        setYtDlpStatus({ ok: true, text: `Actualizado a v${res.version}` });
        fetchSystemInfo();
      } else {
        setYtDlpStatus({ ok: false, text: res?.error || "Error al actualizar" });
      }
    } catch {
      setYtDlpStatus({ ok: false, text: "Error al actualizar yt-dlp" });
    } finally {
      setUpdatingYtDlp(false);
    }
  };

  const update = (key, value) => {
    const newSettings = { ...settings, [key]: value };
    setSettings(newSettings);
    saveSettings(newSettings);
    onSettingsChange?.(newSettings);

    if (key === "windowMode" && window.electronAPI?.setWindowMode) {
      window.electronAPI.setWindowMode(value);
    }
  };

  const handleClearCache = async () => {
    setClearing(true);
    setClearStatus(null);
    try {
      const res = await fetch(`${API}/cache/clear`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setClearStatus("ok");
      await fetchCacheInfo();
      setTimeout(() => setClearStatus(null), 2500);
    } catch {
      setClearStatus("error");
      setTimeout(() => setClearStatus(null), 3000);
    } finally {
      setClearing(false);
    }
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

          {/* Inteligencia Artificial */}
          <div className="settings-section">
            <h3 className="settings-section-title">🤖 Inteligencia Artificial (Whisper)</h3>

            <div className="settings-item">
              <label className="settings-label">Modelo de transcripción / alineación</label>
              <div className="option-row">
                {Object.entries(WHISPER_MODELS).map(([key, val]) => (
                  <button
                    key={key}
                    className={`option-btn ${settings.whisperModel === key ? "active" : ""}`}
                    onClick={() => update("whisperModel", key)}
                    title={val.desc}
                  >
                    {val.label}
                  </button>
                ))}
              </div>
              <p className="settings-hint">
                {WHISPER_MODELS[settings.whisperModel]?.desc || WHISPER_MODELS.medium.desc}. El primer uso descarga el modelo elegido automáticamente.
              </p>
            </div>

            <div className="settings-item">
              <label className="settings-label">Idioma preferido</label>
              <div className="option-row">
                {Object.entries(WHISPER_LANGUAGES).map(([key, label]) => (
                  <button
                    key={key}
                    className={`option-btn ${settings.whisperLanguage === key ? "active" : ""}`}
                    onClick={() => update("whisperLanguage", key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="settings-hint">Usa "Automático" para todo tipo de canciones o fija "Español" para evitar confusiones en intros.</p>
            </div>
          </div>

          {/* Sistema */}
          <div className="settings-section">
            <h3 className="settings-section-title">💾 Sistema</h3>

            {isElectron && (
              <div className="settings-item">
                <label className="settings-label">Modo de ventana</label>
                <div className="option-row">
                  {Object.entries(WINDOW_MODES).map(([key, val]) => (
                    <button
                      key={key}
                      className={`option-btn ${settings.windowMode === key ? "active" : ""}`}
                      onClick={() => update("windowMode", key)}
                    >
                      {val.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="settings-item">
              <label className="settings-label">Caché de audio</label>
              <div className="cache-row">
                <span className="cache-info">
                  {cacheInfo ? `${cacheInfo.count} archivos en caché` : "Cargando..."}
                </span>
                <button
                  className={`cache-clear-btn ${clearStatus === "ok" ? "cleared" : ""}`}
                  onClick={handleClearCache}
                  disabled={clearing}
                >
                  {clearStatus === "ok"
                    ? "✅ Limpiado"
                    : clearStatus === "error"
                    ? "⚠️ Error al limpiar"
                    : clearing
                    ? "Limpiando..."
                    : "🗑️ Limpiar caché"}
                </button>
              </div>
              <p className="settings-hint">Elimina los archivos de audio descargados. Las canciones se volverán a descargar cuando las abras.</p>
            </div>

            {systemInfo && (
              <div className="settings-item">
                <label className="settings-label">Motor de IA y entorno</label>
                <div className="system-info-card">
                  <div><strong>Aceleración:</strong> {systemInfo.cuda ? `⚡ CUDA (${systemInfo.gpu_name})` : "🖥️ CPU"}</div>
                  <div><strong>Motor Whisper:</strong> {systemInfo.whisper_engine || "openai-whisper"} · modelo <code>{settings.whisperModel}</code></div>
                  <div><strong>Python / PyTorch:</strong> {systemInfo.python} · {systemInfo.torch}</div>
                  <div><strong>YouTube (yt-dlp):</strong> {systemInfo.yt_dlp}</div>
                </div>
              </div>
            )}

            {isElectron && (
              <div className="settings-item">
                <label className="settings-label">Mantenimiento</label>
                <div className="option-row">
                  <button
                    className="option-btn"
                    onClick={handleUpdateYtDlp}
                    disabled={updatingYtDlp}
                  >
                    {updatingYtDlp ? "⏳ Actualizando yt-dlp..." : "🔄 Actualizar yt-dlp"}
                  </button>
                  <button
                    className="option-btn"
                    onClick={() => window.electronAPI?.openSetupWizard?.()}
                  >
                    🛠️ Verificar entorno y modelos
                  </button>
                  <button
                    className="option-btn"
                    onClick={handleCheckUpdates}
                    disabled={checkingUpdate}
                  >
                    {checkingUpdate ? "⏳ Buscando..." : "⬆️ Buscar actualizaciones"}
                  </button>
                </div>
                {ytDlpStatus && (
                  <p className="settings-hint" style={{ color: ytDlpStatus.ok ? "#22c55e" : "var(--accent2)" }}>
                    {ytDlpStatus.ok ? `✅ ${ytDlpStatus.text}` : `⚠️ ${ytDlpStatus.text}`}
                  </p>
                )}
                {updateResult && (
                  <div className="settings-hint" style={{ marginTop: "4px" }}>
                    {updateResult.ok && updateResult.updateAvailable ? (
                      <span style={{ color: "var(--accent)" }}>
                        ✨ Nueva versión <strong>v{updateResult.latestVersion}</strong> disponible —{" "}
                        <button
                          className="badge-action-btn"
                          onClick={() => {
                            const url = updateResult.downloadUrl || updateResult.releaseUrl;
                            window.electronAPI?.openExternal?.(url);
                          }}
                        >
                          ⬇️ Descargar instalador
                        </button>
                      </span>
                    ) : updateResult.ok ? (
                      <span style={{ color: "#22c55e" }}>✅ Estás usando la última versión (v{appVersion})</span>
                    ) : (
                      <span style={{ color: "var(--accent2)" }}>⚠️ {updateResult.error || "Error al comprobar actualizaciones"}</span>
                    )}
                  </div>
                )}
              </div>
            )}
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
                { icon: "⌨️", title: "Atajos de teclado", desc: "Espacio (Play/Pausa), ← / → (±5s), ↑ / ↓ (Volumen), F (Modo Karaoke pantalla completa), Esc (Salir)." },
                { icon: "⚙️", title: "Ajustes", desc: "Cambia el color de la app, tamaño de letra, modelo de Whisper, modo de pantalla y nombre del local desde aquí." },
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
              <p className="credits-tagline">by Hizoka · v{appVersion}</p>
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
