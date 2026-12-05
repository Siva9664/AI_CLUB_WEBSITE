import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';
import { Avatar } from '@design-system';

const LoginPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background flex items-center justify-center">
        <div className="max-w-md w-full glass-level-2 glass-border rounded-3xl p-8">
          <h1 className="text-3xl font-bold text-text-primary mb-6">Sign In</h1>
          
          <form className="space-y-4">
            <div className="glass-input">
              <label className="block text-sm font-medium text-text-secondary mb-2">
                Email
              </label>
              <input
                type="email"
                className="neu-input"
                placeholder="your@email.com"
                required
              />
            </div>
            
            <div className="glass-input">
              <label className="block text-sm font-medium text-text-secondary mb-2">
                Password
              </label>
              <input
                type="password"
                className="neu-input"
                placeholder="••••••••"
                required
              />
            </div>
            
            <NeuButton variant="primary" size="md" type="submit">
              Sign In
            </NeuButton>
            
            <GlassCard className="mt-4 p-4 rounded-xl">
              <p className="text-sm text-text-muted">
                Don't have an account? <NeuButton variant="ghost" size="sm">
                Sign Up
              </NeuButton>
              </p>
            </GlassCard>
          </GlassCard>
        </div>
      </section>
    </main>
  );
};

export default LoginPage;\n"