/** Placeholder blocks shown while a page's data loads. */
export default function Skeleton({ label, rows = 3, compact = false }) {
  return <div className="skeleton-block" role="status" aria-label={label}>
    {Array.from({ length: rows }, (_, index) => <span key={index} className={`skeleton ${compact ? "skeleton-row" : "skeleton-card"}`} />)}
  </div>;
}
