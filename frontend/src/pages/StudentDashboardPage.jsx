// Layout helpers shared by the administration pages that are still on the older page chrome.
export function PageHead({ eyebrow,title,text,action }) {
  return <div className="dash-page-head"><div><span className="portal-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{text}</p></div>{action && <div className="portal-head-action">{action}</div>}</div>;
}

export function StateMessage({ children,tone = 'loading' }) {
  return <div className={`dash-card dash-empty portal-state is-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}
