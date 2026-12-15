import { useEffect, useRef } from "react";
import Icon from "./dashboard-icon";

// A small modal: closes on Escape or a click outside, and takes focus when it opens.
export default function Dialog({ label, onClose, children, className = "" }) {
  const ref = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.querySelector("input, select, textarea, button:not(.dialog-close)")?.focus();
    const onKey = (event) => { if (event.key === "Escape") close.current(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); previous?.focus?.(); };
  }, []);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={ref} className={`project-dialog ${className}`} role="dialog" aria-modal="true" aria-label={label}>
      <button type="button" className="icon-button dialog-close" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
      {children}
    </section>
  </div>;
}
