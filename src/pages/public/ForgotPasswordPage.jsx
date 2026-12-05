import React from 'react';
import { NeuButton } from '@design-system';

const ForgotPasswordPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background flex items-center justify-center">
        <div className="max-w-md w-full glass-level-2 glass-border rounded-3xl p-8">
          <h1 className="text-2xl font-bold text-text-primary mb-6">Forgot Password</h1>
          <p className="text-text-muted mb-6">
            Enter your email address to reset your password.
          </p>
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
            <NeuButton variant="primary" size="md" type="submit">
              Send Reset Link
            </NeuButton>
          </form>
        </div>
      </section>
    </main>
  );
};

export default ForgotPasswordPage;
