import { useEffect } from 'react';
import { CLUB_NAME } from '../config/brand';
import { Wordmark } from '../site/Brand';
import '../components/Dashboard.css';
import './legacy-bridge.css';

/**
 * Distraction-free examination layout: no navigation, no chatbot, no 3D and
 * no animation. Only the club mark, the assessment and its own controls.
 */
export default function ExamShell({ title = 'Assessment', children }) {
  useEffect(() => { document.title = `${title} — ${CLUB_NAME}`; }, [title]);
  return <div className="exam-shell">
    <header className="exam-topbar">
      <Wordmark size={30} />
      <p className="m-0 min-w-0 truncate text-sm font-semibold text-muted">{CLUB_NAME} · Examination</p>
    </header>
    <main id="workspace-content" tabIndex={-1} className="exam-content outline-none">
      <div className="dash-legacy exam-legacy">{children}</div>
    </main>
  </div>;
}
