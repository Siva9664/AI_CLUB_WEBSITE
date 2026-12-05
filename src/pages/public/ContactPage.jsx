import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';

const ContactPage = () => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background">
        <div className="max-w-7xl mx-auto px-4">
          <h1 className="text-4xl font-bold text-text-primary mb-8">
            Contact Us
          </h1>
          <GlassCard className="p-8 rounded-3xl mb-8">
            <h2 className="text-2xl font-bold text-text-primary mb-6">Get in Touch</h2>
            <p className="text-text-muted mb-6">
              Have a question or want to collaborate with us? Fill out the form
              below and we'll get back to you shortly.
            </p>
            <form className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-text-secondary mb-2">
                    Name
                  </label>
                  <input
                    type="text"
                    className="neu-input"
                    placeholder="Your name"
                    required
                  />
                </div>
                <div>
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
              </div>
              <div>
                <label className="block text-sm font-medium text-text-secondary mb-2">
                    Message
                  </label>
                  <textarea
                    className="neu-input textarea"
                    rows={4}
                    placeholder="Your message..."
                  ></textarea>
                </div>
              </div>
              <NeuButton variant="primary" size="md" type="submit">
                Send Message
              </NeuButton>
            </form>
          </GlassCard>
          
          <GlassCard className="p-6 rounded-3xl mt-8">
            <h2 className="text-2xl font-bold text-text-primary mb-4">Location</h2>
            <p className="text-text-muted mb-4">
              AI Club Headquarters
              123 Innovation Drive
              City, State 12345
            </p>
            <p className="text-text-muted">
              <strong>Email:</strong> info@ai-club.example.com
            </p>
            <p className="text-text-muted">
              <strong>Phone:</strong> (555) 123-4567
            </p>
          </GlassCard>
        </div>
      </section>
    </main>
  );
};

export default ContactPage;\n"