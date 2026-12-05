import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';

const AchievementsPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-4xl font-bold text-text-primary mb-8">
            Achievements
          </h1>
          <GlassCard className="p-6 rounded-xl mb-6">
            <h2 className="text-2xl font-bold text-text-primary">Our Achievements</h2>
            <p className="text-text-muted mb-4">
              Celebrate our club's accomplishments and milestones.
            </p>
            <NeuButton variant="secondary" size="md">View All</NeuButton>
          </GlassCard>
          
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {/* Achievement 1 */}
            <GlassCard className="p-4 rounded-xl">
              <h3 className="text-xl font-bold text-text-primary">Hackathon Winner</h3>
              <p className="text-text-muted mt-2">Won 1st place at regional hackathon</p>
              <p className="text-xs text-text-muted opacity-75">2024</p>
            </GlassCard>
            
            <GlassCard className="p-4 rounded-xl">
              <h3 className="text-xl font-bold text-text-primary">Research Paper</h3>
              <p className="text-text-muted mt-2">Published paper on neural networks</p>
              <p className="text-xs text-text-muted opacity-75">2024</p>
            </GlassCard>
            
            <GlassCard className="p-4 rounded-xl">
              <h3 className="text-xl font-bold text-text-primary">Community Contribution</h3>
              <p className="text-text-muted mt-2">Volunteered 200+ hours</p>
              <p className="text-xs text-text-muted opacity-75">2024</p>
            </GlassCard>
          </div>
        </div>
      </section>
    </main>
  );
};
export default AchievementsPage;
