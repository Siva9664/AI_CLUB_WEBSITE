import React from 'react';
import { NeuButton } from '@design-system';
import Avatar from '../design-system/Avatar/Avatar';

interface NavbarProps {
  userName?: string;
  userRole?: 'student' | 'admin' | null;
  showSearch?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/* ==========================================================================
   Navbar — RENDER
   ========================================================================== */

export const Navbar: React.FC<NavbarProps> = ({
  userName = 'Guest',
  userRole = null,
  showSearch = false,
  className,
  children,
}) => {
  return (
    <nav className="fixed top-0 left-0 right-0 z-50 backdrop-blur-xl bg-[rgba(5,6,10,0.6)] border-b border-glass/40 glass-shadow">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 sm:h-16 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <svg className="w-8 h-8 text-cyan-400" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
          <span className="text-xl font-bold text-text-primary">AI Club</span>
        </div>

        <div className="hidden sm:flex items-center gap-8">
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">Home</button>
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">About</button>
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">Events</button>
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">Gallery</button>
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">Achievements</button>
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">News</button>
          <button className="text-sm font-medium text-text-secondary hover:text-text-primary">Contact</button>
        </div>

        <div className="flex items-center gap-3">
          {showSearch && (
            <div className="relative">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                type="text"
                placeholder="Search..."
                className="pl-8 py-2 px-3 w-48 h-8 text-sm text-text-muted bg-surface-1 rounded-full focus:outline-none focus:ring-2 focus:ring-cyan-400 focus:ring-offset-2"
                aria-label="Search"
              />
            </div>
          )}

          {userRole && (
            <div className="relative">
              <Avatar size="sm" hasInitials initials={userName} />
              <svg className="absolute right-1 top-1/2 -translate-y-1/2 text-text-muted" viewBox="0 0 24 24" fill="currentColor">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </div>
          )} : (
            <button className="px-4 py-2 text-sm font-medium text-text-primary hover:text-text-secondary">Login</button>
          )}
        </div>
      </div>
    </nav>
  );
};