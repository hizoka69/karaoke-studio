import { useState } from "react";

const API = "http://localhost:8765";

export default function Queue({ onPlaySong, queue = [], onQueueChange }) {

  const handlePlay = async (item) => {
    try {
      onPlaySong(item);
    } catch {}
  };

  const handleRemove = async (id) => {
    try {
      await fetch(`${API}/queue/${id}`, { method: "DELETE" });
      onQueueChange();
    } catch {}
  };

  if (queue.length === 0) return null;

  return (
    <div className="queue-panel">
      <div className="queue-panel-header">
        <span>📋 Cola de canciones</span>
        <span className="queue-panel-count">{queue.length} pendientes</span>
      </div>
      <div className="queue-panel-list">
        {queue.map((item, i) => (
          <div key={item.id} className="queue-panel-item">
            <span className="queue-panel-num">{i + 1}</span>
            <img src={item.thumbnail} alt="" className="queue-panel-thumb" />
            <div className="queue-panel-info">
              <p className="queue-panel-title">{item.parsed_title || item.title}</p>
              <p className="queue-panel-singer">
                👤 {item.singer || "Sin nombre"}
                {item.karaoke_experience && <span className="queue-karaoke-badge"> 🎤 Full karaoke</span>}
              </p>
            </div>
            <div className="queue-panel-actions">
              <button className="queue-play-btn" onClick={() => handlePlay(item)}>▶ Poner</button>
              <button className="queue-remove-btn" onClick={() => handleRemove(item.id)}>✕</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}