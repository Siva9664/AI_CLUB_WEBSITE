import React from 'react';
import './Footer.css';

/* ==========================================================================
   Footer — AI Club Website
   A footer with glassmorphism styling
   ========================================================================== */

export const FooterProps = {
  /** Whether to show the "Back to Top" button */
  showBackToTop?: boolean,
  className?: string,
  children?: React.ReactNode,
};

/* ==========================================================================
   Footer — RENDER
   ========================================================================== */

export const Footer: React.FC = ({
  showBackToTop = true,
  className,
  children,
}) => {
  return (
    <footer className="mt-auto bg-surface-1 border-t border-glass/40 glass-shadow py-12 sm:py-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 mb-8">
          {/* About */}
          <div>
            <h3 className="text-xl font-bold text-text-primary mb-4">AI Club</h3>
            <p className="text-text-muted">
              A community of students, researchers, and enthusiasts passionate about
              artificial intelligence and machine learning.
            </p>
          </div>

          {/* Links */}
          <div>
            <h4 className="font-semibold text-text-primary mb-3">Links</h4>
            <ul className="space-y-2 text-text-muted">
              <li>
                <a href="/">Home</a>
              </li>
              <li>
                <a href="/about">About</a>
              </li>
              <li>
                <a href="/events">Events</a>
              </li>
              <li>
                <a href="/gallery">Gallery</a>
              </li>
              <li>
                <a href="/achievements">Achievements</a>
              </li>
            </ul>
          </div>

          {/* Resources */}
          <div>
            <h4 className="font-semibold text-text-primary mb-3">Resources</h4>
            <ul className="space-y-2 text-text-muted">
              <li>
                <a href="/news">News</a>
              </li>
              <li>
                <a href="/contact">Contact</a>
              </li>
              <li>
                <a href="/login">Login</a>
              </li>
            </ul>
          </div>

          {/* Contact */}
          <div>
            <h4 className="font-semibold text-text-primary mb-3">Contact</h4>
            <ul className="space-y-2 text-text-muted">
              <li>
                <a href="mailto:contact@ai.club">contact@ai.club</a>
              </li>
              <li>
                <a href="#">Discord</a>
              </li>
              <li>
                <a href="#">GitHub</a>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom */}
        <div className="pt-8 border-t border-glass/20 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-text-muted text-sm">
            2024 AI Club. All rights reserved.
          </p>
          <div className="flex gap-2">
            <a
              href="https://discord.gg/ai-club"
              target="_blank"
              rel="noopener noreferrer"
              className="text-text-muted hover:text-cyan-400 transition-colors"
            >
              Discord
            </a>
            <a
              href="https://github.com/ai-club"
              target="_blank"
              rel="noopener noreferrer"
              className="text-text-muted hover:text-cyan-400 transition-colors"
            >
              GitHub
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
};

/* ==========================================================================
   Footer — CSS
   ========================================================================== */

export default Footer.CSS = `
.footer {
  background: var(--surface-1);
  border-top: 1px solid var(--border-glass);
  box-shadow: var(--glass-shadow);
}

.footer h3,
.footer h4 {
  color: var(--text-primary);
}

.footer a {
  color: var(--text-muted);
  transition: color var(--duration-fast) var(--easing-expo-out);
}

.footer a:hover {
  color: var(--accent-cyan);
}

.footer .copyright {
  color: var(--text-muted);
  font-size: var(--text-sm);
}

.footer .social-links a {
  color: var(--text-muted);
  font-size: var(--text-sm);
  padding: 0.25rem;
  border-radius: var(--radius-sm);
}

.footer .social-links a:hover {
  color: var(--accent-cyan);
  background: var(--surface-2);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .footer a {
    transition: none !important;
  }
}
`;