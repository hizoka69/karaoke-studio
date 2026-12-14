import { API } from "./api";
import Icon from "./Icons";

export default function Queue({ onPlaySong, queue = [], onQueueChange }) {
  const handlePlay = (item) => {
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
        <span><Icon name="list-music" size={15} /> Cola de canciones</span>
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
                <Icon name="user" size={12} /> {item.singer || "Sin nombre"}
                {item.withKaraoke && (
                  <span className="queue-karaoke-badge">
                    <Icon name="mic" size={12} /> Full karaoke
                  </span>
                )}
              </p>
            </div>
            <div className="queue-panel-actions">
              <button className="queue-play-btn" onClick={() => handlePlay(item)}>
                <Icon name="play" size={12} /> Poner
              </button>
              <button className="queue-remove-btn" onClick={() => handleRemove(item.id)} aria-label="Quitar de la cola">
                <Icon name="x" size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
