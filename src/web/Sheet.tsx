import type { ReactNode } from "react";

/** Pannello a comparsa dal basso (telefono) / finestra centrata (PC). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>{title}</h2>
          <button className="icon" onClick={onClose} aria-label="Chiudi">
            ✕
          </button>
        </header>
        <div className="sheet-body stack">{children}</div>
      </div>
    </div>
  );
}
