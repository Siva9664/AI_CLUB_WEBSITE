import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';

const EventsPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-4xl font-bold text-text-primary mb-8">
            Upcoming Events
          </h1>
          <GlassCard className="p-6 rounded--xl mb-8">
            <h2 className="text-2xl font-bold text-text-primary">Featured Events</h2>
            <p className="text-text-muted mb-4">Here are our upcoming events:</p>
            <ul className="list-disc list-inside text-text-muted space-y-2">
              <li>AI Workshop: Neural Networks (March 15)</li>
              <li>Hackathon 2024 (April 10-12)</li>
              <li>Guest Lecture: Dr. Smith (April 20)</li>
            </ul>
          </GlassCard>
          
            <p className="text-text-muted">View all upcoming events on our calendar.</p>
          </GlassCard>
        </div>
      </section>

      {/* Past Events */}
      <section className="py-12 md:py-20 bg-surface-1 glass-level-2 glass-border">
        <div className="max-w-7xl mx-auto px-4">
          <h2 className="text-3xl font-bold text-text-primary mb-8">Past Events</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <GlassCard className="p-5">
              <h3 className="text-xl font-bold text-text-primary">Previous Hackathon</h3>
              <p className="text-text-muted mt-2">Our annual hackathon was a great success!</p>
              <p className="text-xs text-text-muted opacity-75">March 2024</p>
            </GlassCard>
            <GlassCard className="p-5">
              <h3 className="text-xl font-bold text-text-primary">Guest Lecture</h3>
              <p className="text-text-muted mt-2">Dr. Smith's lecture on AI ethics.</p>
              <p className="text-xs text-text-muted opacity-75">March 2024</p>
            </GlassCard>
            <GlassCard className="p-5">
              <h3 className="text-xl font-bold text-text-primary">Workshop on AI Ethics</h3>
              <p className="text-text-muted mt-2">Ethics workshop with industry experts.</p>
              <p className="text-xs text-text-muted opacity-75">February 2024</p>
            </GlassCard>
          </div>
        </div>
      </section>
    </main>
  );
};

export default EventsPage;\n"