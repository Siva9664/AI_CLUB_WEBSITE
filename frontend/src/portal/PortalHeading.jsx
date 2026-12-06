/** Page heading used by portal screens. */
export default function PortalHeading({ eyebrow, title, description, actions }) {
  return <header className="mb-6 flex flex-wrap items-end justify-between gap-4 md:mb-8">
    <div className="min-w-0 max-w-3xl">
      {eyebrow && <p className="eyebrow m-0 mb-2">{eyebrow}</p>}
      <h1 className="m-0 text-2xl md:text-3xl">{title}</h1>
      {description && <p className="mb-0 mt-2 text-muted">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </header>;
}
