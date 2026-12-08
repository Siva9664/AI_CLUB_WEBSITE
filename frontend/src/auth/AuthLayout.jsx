import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { INSTITUTION } from '../config/brand';
import { Brand } from '../site/Brand';
import { NetworkBackdrop } from '../three/HeroScene';
import ThemeToggle from '../site/ThemeToggle';

/**
 * Two-column layout for sign-in and password pages (no chatbot). The glass card sits over the particle network,
 * which leans toward the cursor on capable devices and is a static drawing otherwise (three/HeroScene.jsx).
 */
export default function AuthLayout({ title, description, children, back = { to: '/', label: 'Back to website' } }) {
  return <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,36rem)]">
    <a href="#auth-main" className="skip-link">Skip to form</a>
    <div className="lab-backdrop" aria-hidden="true" />
    <NetworkBackdrop className="auth-backdrop" />
    <aside className="relative z-[1] hidden overflow-hidden border-r border-line lg:flex lg:flex-col lg:justify-between lg:p-12" aria-label="About the member platform">
      <Brand subtitle="Member platform" />
      <div className="relative max-w-md">
        <h2 className="m-0 text-3xl">One secure sign-in for members and staff.</h2>
        <p className="mb-0 mt-3 text-muted">{INSTITUTION}</p>
        <ul className="m-0 mt-6 grid list-none gap-2 p-0 text-sm text-muted">
          <li className="inline-flex items-center gap-2"><ShieldCheck size={16} aria-hidden="true" className="text-link" />Access is determined by your account role</li>
          <li className="inline-flex items-center gap-2"><KeyRound size={16} aria-hidden="true" className="text-link" />HTTP-only sessions with CSRF protection</li>
        </ul>
      </div>
    </aside>
    <main id="auth-main" tabIndex={-1} className="relative z-[1] flex flex-col px-4 py-6 outline-none sm:px-8 lg:px-12">
      <div className="flex items-center justify-between gap-3">
        <Link to={back.to} className="inline-flex items-center gap-2 rounded-lg text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={16} aria-hidden="true" />{back.label}</Link>
        <ThemeToggle />
      </div>
      <div className="mx-auto grid w-full max-w-md flex-1 content-center py-10">
        <div className="mb-8 lg:hidden"><Brand subtitle="Member platform" /></div>
        <div className="ui-glass p-6 sm:p-8">
          <h1 className="m-0 text-3xl">{title}</h1>
          {description && <p className="mb-0 mt-2 text-muted">{description}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </main>
  </div>;
}
