import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';
import { Avatar } from '@design-system';

const HomePage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="relative py-24 md:py-32 bg-background">
        <h1 className="text-4xl md:text-5xl font-bold text-text-primary mb-4">
          Welcome to AI Club
        </h1>
        <p className="text-text-muted mb-6">
          Discover innovative projects, connect with the community,
          and explore our latest achievements.
        </p>
        <NeuButton variant="primary" size="md">
          Explore Club Activities
        </NeuButton>
      </section>

      <section className="py-12 md:py-20 bg-surface-1 glass-level-2 glass-border rounded-3xl mb-12">
        <div className="max-w-7xl mx-auto px-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <GlassCard className="p-6">
              <h3 className="text-xl font-bold text-text-primary">Innovation Campus</h3>
              <p className="text-text-muted mt-2">Explore cutting-edge AI projects.</p>
            </GlassCard>
            <GlassCard className="p-6">
              <h3 className="text-xl font-bold text-text-primary">Achievements Hub</h3>
              <p className="text-text-muted mt-2">Track and showcase your achievements.</p>
            </GlassCard>
            <GlassCard className="p-6">
              <h3 className="text-xl font-bold text-text-primary">Community Hub</h3>
              <p className="text-text-muted mt-2">Connect with club members.</p>
            </GlassCard>
          </div>
        </div>
      </section>

      <section className="py-16 md:py-24 bg-gradient-to-b from-surface-1 to-background glass-level-2 glass-border rounded-3xl">
        <div className="max-w-4xl mx-auto px-4 text-center">
          <h2 className="text-3xl font-bold text-text-primary mb-6">Ready to Get Started?</h2>
          <NeuButton variant="primary" size="lg">Get Started</NeuButton>
        </div>
      </section>

      <section className="py-12 md:py-20 bg-surface-1 glass-level-2 glass-border">
        <div className="max-w-7xl mx-auto px-4">
          <h2 className="text-3xl font-bold text-text-primary mb-8">Latest News</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <GlassCard className="p-5">
              <h3 className="text-xl font-bold text-text-primary">New AI Research Initiative</h3>
              <p className="text-text-muted mt-2">Our latest research initiative focuses on neural network optimization.</p>
            </GlassCard>
            <GlassCard className="p-5">
              <h3 className="text-xl font-bold text-text-primary">Club Competition 2024</h3>
              <p className="text-text-muted mt-2">Annual club competition with amazing prizes.</p>
            </GlassCard>
            <GlassCard className="p-5">
              <h3 className="text-xl font-bold text-text-primary">Upcoming Workshop</h3>
              <p className="text-text-muted mt-2">Machine learning workshop with industry experts.</p>
            </GlassCard>
          </div>
        </div>
      </section>
    </main>
  );
};

export default HomePage;\n"