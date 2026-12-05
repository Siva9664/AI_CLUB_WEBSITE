import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';

const AboutPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background">
        <div className="max-w-4xl mx-auto px-4">
          <h1 className="text-4xl font-bold text-text-primary mb-8">
            About AI Club
          </h1>
          <GlassCard className="p-8 rounded-3xl">
            <h2 className="text-2xl font-bold text-text-primary mb-6">
              Our Mission
            </h2>
            <p className="text-text-muted leading-relaxed mb-6">
              The AI Club is a community of students, researchers, and enthusiasts
              passionate about artificial intelligence and machine learning. Our
              mission is to foster innovation, collaboration, and learning in the
              field of AI.
            </p>
            <p className="text-text-muted mb-6">
              We offer workshops, hackathons, networking events, and access to
              cutting-edge resources for all skill levels.
            </p>
            <NeuButton variant="primary" size="md">Learn More</NeuButton>
          </GlassCard>
          
          <GlassCard className="p-8 rounded-3xl mt-8">
            <h2 className="text-2xl font-bold text-text-primary mt-0">Our Team</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <Avatar size="sm" hasInitials initials="AI" />
              <Avatar size="sm" hasInitials initials="GS" />
              <Avatar size="sm" hasInitials initials="CN" />
              <Avatar size="sm" hasInitials initials="RM" />
            </div>
          </GlassCard>
        </div>
      </section>
    </main>
  );
};

export default AboutPage;\n"