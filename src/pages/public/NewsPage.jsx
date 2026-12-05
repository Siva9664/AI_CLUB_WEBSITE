import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';

const NewsPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-4xl font-bold text-text-primary mb-8">
            News
          </h1>
          <GlassCard className="p-6 rounded-xl mb-8">
            <h2 className="text-2xl font-bold text-text-primary">Latest News</h2>
            <p className="text-text-muted mb-4">
              Stay updated with our latest news and announcements.
            </p>
            <NeuButton variant="secondary" size="md">Read More</NeuButton>
          </GlassCard>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* News item 1 */}
            <GlassCard className="p-4 rounded-xl">
              <h3 className="text-xl font-bold text-text-primary">New AI Research Initiative</h3>
              <p className="text-text-muted mt-2">Our latest research initiative focuses on neural network optimization.</p>
              <p className="text-xs text-text-muted opacity-75">2 days ago</p>
            </GlassCard>
            
            <GlassCard className="p-4 rounded-xl">
              <h3 className="text-xl font-bold text-text-primary">Club Competition 2024</h3>
              <p className="text-text-muted mt-2">Annual club competition with amazing prizes.</p>
              <p className="text-xs text-text-muted opacity-75">1 week ago</p>
            </GlassCard>
            
            <GlassCard className="p-4 rounded-xl">
              <h3 className="text-xl font-bold text-text-primary">Upcoming Workshop</h3>
              <p className="text-text-muted mt-2">Machine learning workshop with industry experts.</p>
              <p className="text-xs text-text-muted opacity-75">3 days ago</p>
            </GlassCard>
          </div>
        </div>
      </section>
    </main>
  );
};

export default NewsPage;\n"