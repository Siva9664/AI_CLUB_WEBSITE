import { cx } from '../ui';

export function Section({ id, eyebrow, title, description, children, className, actions }) {
  const headingId = id ? `${id}-title` : undefined;
  return <section id={id} aria-labelledby={headingId} className={cx('scroll-mt-24 py-14 md:py-20', className)}>
    <div className="site-container">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 md:mb-10">
        <div className="max-w-2xl">
          {eyebrow && <p className="eyebrow m-0 mb-3">{eyebrow}</p>}
          <h2 id={headingId} className="m-0 text-3xl md:text-4xl">{title}</h2>
          {description && <p className="mb-0 mt-3 text-base text-muted md:text-lg">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  </section>;
}

export function PageHeader({ eyebrow, title, description, children }) {
  return <header className="border-b border-line">
    <div className="site-container py-12 md:py-16">
      {eyebrow && <p className="eyebrow m-0 mb-3">{eyebrow}</p>}
      <h1 className="m-0 text-4xl md:text-5xl">{title}</h1>
      {description && <p className="mb-0 mt-4 max-w-2xl text-base text-muted md:text-lg">{description}</p>}
      {children}
    </div>
  </header>;
}
