import React from 'react';
import { GlassCard } from '@design-system';
import { Avatar } from '@design-system';

const GalleryPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-4xl font-bold text-text-primary mb-8">
            Gallery
          </h1>
          <GlassCard className="p-6 rounded-xl mb-8">
            <h2 className="text-2xl font-bold text-text-primary">Our Gallery</h2>
            <p className="text-text-muted mb-6">
              View highlights from our recent events and activities.
            </p>
          </GlassCard>
          
          <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
            {/* Gallery item 1 */}
            <GlassCard className="p-4 rounded-xl">
              <img
                src="/placeholder-gallery-1.jpg"
                alt="Gallery event 1"
                className="w-full h-48 object-cover rounded-xl mb-4"
              />
              <h3 className="text-xl font-bold text-text-primary">AI Workshop</h3>
              <p className="text-text-muted mt-2">April 15, 2024</p>
            </GlassCard>
            
            <GlassCard className="p-4 rounded-xl">
              <img
                src="/placeholder-gallery-2.jpg"
                alt="Gallery event 2"
                className="w-full h-48 object-cover rounded-xl mb-4"
              />
              <h3 className="text-xl font-bold text-text-primary">AI Competition</h3>
              <p className="text-text-muted mt-2">April 10, 2024</p>
            </GlassCard>
            
            <GlassCard className="p-4 rounded-xl">
              <img
                src="/placeholder-gallery-3.jpg"
                alt="Gallery event 3"
                className="w-full h-48 object-cover rounded-xl mb-4"
              />
              <h3 className="text-xl font-bold text-text-primary">Guest Lecture</h3>
              <p className="text-text-muted mt-2">April 10, 2024</p>
            </GlassCard>
          </div>
        </div>
      </section>
    </main>
  );
};

export default GalleryPage;\n"