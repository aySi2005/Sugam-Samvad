export default function PageHero({ title, headingId, label, children }) {
  return (
    <header className="dip-page-hero">
      <div className="dip-wrap dip-page-hero-inner">
        {label && <p className="dip-overline">{label}</p>}
        <h1 id={headingId}>{title}</h1>
        {children}
      </div>
    </header>
  );
}
