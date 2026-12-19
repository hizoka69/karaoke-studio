import { useState, useEffect, useRef } from "react";
import Icon from "./Icons";

const DEFAULT_STEPS = [
  { id: "python", label: "Creando el entorno de Python...", status: "queued" },
  { id: "deps", label: "Instalando dependencias...", status: "queued" },
  { id: "models", label: "Descargando modelos...", status: "queued" },
  { id: "verify", label: "Verificando la instalación...", status: "queued" },
];

const STATUS_BADGE = {
  done: "Listo",
  running: "En curso...",
  queued: "En cola",
  error: "Error",
};

export default function SetupWizard() {
  const isRepair = new URLSearchParams(window.location.search).get("repair") === "1";

  const [steps, setSteps] = useState(DEFAULT_STEPS);
  const [currentStep, setCurrentStep] = useState(1);
  const [overallPercent, setOverallPercent] = useState(0);
  const [detail, setDetail] = useState("Preparando entorno...");
  const [hardware, setHardware] = useState(null);
  const [logs, setLogs] = useState([]);
  const [showLogs, setShowLogs] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [completed, setCompleted] = useState(false);
  const [running, setRunning] = useState(false);

  const startedRef = useRef(false);
  const bootstrapRef = useRef(null);
  const logsEndRef = useRef(null);

  const launchSetup = async (bootInfo) => {
    if (!window.electronAPI?.startSetup) return;
    setErrorMsg(null);
    setCompleted(false);
    setRunning(true);

    const options =
      isRepair && bootInfo?.hasLocalPython && bootInfo?.localPythonExe
        ? { reuseLocalPython: true, localPythonExe: bootInfo.localPythonExe }
        : {};

    await window.electronAPI.startSetup(options);
  };

  useEffect(() => {
    if (!window.electronAPI) return;

    const unsubStatus = window.electronAPI.onSetupStatus?.((payload) => {
      if (payload.steps) setSteps(payload.steps);
      if (typeof payload.currentStep === "number") setCurrentStep(payload.currentStep);
      if (typeof payload.overallPercent === "number") setOverallPercent(payload.overallPercent);
      if (payload.detail) setDetail(payload.detail);
      if (payload.hardware) setHardware(payload.hardware);
    });

    const unsubLog = window.electronAPI.onSetupLog?.((entry) => {
      setLogs((prev) => {
        const next = [...prev, entry];
        return next.length > 300 ? next.slice(-300) : next;
      });
    });

    const unsubComplete = window.electronAPI.onSetupComplete?.(() => {
      setRunning(false);
      setCompleted(true);
      setOverallPercent(100);
      setDetail("¡Todo listo! Abriendo Karaoke Studio...");
      setTimeout(() => {
        window.electronAPI?.finishSetupAndLaunch?.();
      }, 1200);
    });

    const unsubError = window.electronAPI.onSetupError?.(({ message }) => {
      setRunning(false);
      setErrorMsg(message || "Ocurrió un error durante la instalación.");
      setShowLogs(true);
    });

    if (!startedRef.current) {
      startedRef.current = true;
      window.electronAPI
        .getSetupBootstrap?.()
        .then((boot) => {
          bootstrapRef.current = boot;
          if (boot?.hardware) setHardware(boot.hardware);
          if (boot?.steps) setSteps(boot.steps);
          if (!boot?.running) {
            launchSetup(boot);
          } else {
            setRunning(true);
          }
        })
        .catch(() => {
          launchSetup(null);
        });
    }

    return () => {
      unsubStatus?.();
      unsubLog?.();
      unsubComplete?.();
      unsubError?.();
    };
  }, []);

  useEffect(() => {
    if (showLogs && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs, showLogs]);

  const completedCount = steps.filter((s) => s.status === "done").length;

  return (
    <div className="setup-screen">
      <div className="setup-wrapper">
        <div className="setup-header">
          <div className="setup-brand">
            <img src="./logo.svg" alt="Karaoke Studio" className="setup-brand-svg" />
            <span className="setup-brand-name">KARAOKE STUDIO</span>
          </div>
          <h1 className="setup-title">Te damos la bienvenida a Karaoke Studio</h1>
          <p className="setup-subtitle">
            Prepararemos todo lo que necesitas para empezar a cantar con IA. La configuración es automática.
          </p>
          {hardware && (
            <div className={`setup-hw-pill ${hardware.hasNvidia || hardware.hasMps ? "hw-gpu" : "hw-cpu"}`}>
              <span className="setup-hw-dot" />
              <span>
                {hardware.hasNvidia
                  ? `GPU detectada: ${hardware.gpuName} (CUDA)`
                  : hardware.hasMps
                  ? `GPU detectada: ${hardware.gpuName} (Apple MPS)`
                  : hardware.label || "Modo CPU"}
              </span>
            </div>
          )}
        </div>

        <div className="setup-card">
          <div className="setup-card-top">
            <div className="setup-card-heading">
              <span className={`setup-pulse-dot ${errorMsg ? "dot-error" : completed ? "dot-done" : ""}`} />
              <span>
                {errorMsg
                  ? "Error en la configuración"
                  : completed
                  ? "Configuración completada"
                  : "Configuración automatizada en curso"}
              </span>
            </div>
            <span className="setup-step-counter">
              {completed ? steps.length : Math.max(completedCount, currentStep)} / {steps.length} Pasos
            </span>
          </div>

          <div className="setup-progress-meta">
            <span className="setup-detail-text">{detail}</span>
            <span className="setup-percent">{overallPercent}%</span>
          </div>

          <div className="setup-progress-track">
            <div
              className={`setup-progress-fill ${errorMsg ? "fill-error" : completed ? "fill-done" : ""}`}
              style={{ width: `${overallPercent}%` }}
            />
          </div>

          <div className="setup-steps-list">
            {steps.map((step, idx) => (
              <div key={step.id} className={`setup-step-row status-${step.status}`}>
                <div className="setup-step-left">
                  <span className={`setup-step-icon icon-${step.status}`}>
                    {step.status === "done"
                      ? <Icon name="check" size={13} strokeWidth={2.6} />
                      : step.status === "error"
                      ? <Icon name="x" size={13} strokeWidth={2.6} />
                      : step.status === "running"
                      ? ""
                      : idx + 1}
                  </span>
                  <span className="setup-step-label">{step.label}</span>
                </div>
                <span className={`setup-step-badge badge-${step.status}`}>
                  {step.status === "running" && step.id === "deps"
                    ? "Instalando..."
                    : step.status === "running" && step.id === "models"
                    ? "Descargando..."
                    : STATUS_BADGE[step.status] || "En cola"}
                </span>
              </div>
            ))}
          </div>

          {errorMsg && (
            <div className="setup-error-box">
              <p className="setup-error-text"><Icon name="alert" size={15} /> {errorMsg}</p>
              <div className="setup-actions">
                <button
                  className="setup-retry-btn"
                  onClick={() => launchSetup(bootstrapRef.current)}
                  disabled={running}
                >
                  <Icon name="refresh" size={14} /> Reintentar configuración
                </button>
                {isRepair && (
                  <button
                    className="setup-back-btn"
                    onClick={() => window.electronAPI?.finishSetupAndLaunch?.()}
                  >
                    <Icon name="arrow-left" size={14} /> Volver a la app
                  </button>
                )}
              </div>
            </div>
          )}

          {completed && (
            <div className="setup-actions" style={{ marginTop: "16px" }}>
              <button
                className="setup-launch-btn"
                onClick={() => window.electronAPI?.finishSetupAndLaunch?.()}
              >
                <Icon name="mic" size={16} /> Empezar a cantar
              </button>
            </div>
          )}

          {!errorMsg && !completed && (
            <p className="setup-footnote">
              Mantén Karaoke Studio abierto. Esto puede tardar unos minutos, según tu conexión y tu equipo.
            </p>
          )}
        </div>

        <div className="setup-logs-accordion">
          <button className="setup-logs-toggle" onClick={() => setShowLogs((v) => !v)}>
            <span><Icon name="terminal" size={15} /> Detalles técnicos y registros</span>
            <span className={`setup-chevron ${showLogs ? "open" : ""}`}>
              <Icon name="chevron-down" size={16} />
            </span>
          </button>

          {showLogs && (
            <div className="setup-logs-body">
              {logs.length === 0 ? (
                <p className="setup-log-empty">Esperando salida del proceso...</p>
              ) : (
                logs.map((entry, idx) => (
                  <div key={idx} className={`setup-log-line log-${entry.level || "info"}`}>
                    <span className="setup-log-ts">[{entry.ts || "--:--:--"}]</span>{" "}
                    <span>{entry.text}</span>
                  </div>
                ))
              )}
              <div ref={logsEndRef} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
