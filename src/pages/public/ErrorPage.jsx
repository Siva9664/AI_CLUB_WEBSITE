import React from 'react';

const ErrorPage = ({ status = 404, title = 'Page Not Found' }) => {
  return (
    <main className="min-h-screen bg-background text-text-primary">
      <section className="py-24 md:py-24 bg-background flex items-center justify-center">
        <div className="max-w-md w-full text-center glass-level-2 glass-border rounded-3xl p-8">
          <h1 className="text-5xl font-bold text-text-primary mb-4">
            {status}
          </h1>
          <h2 className="text-xl font-bold text-text-primary mb-4">
            {title}
          </h2>
          <p className="text-text-muted mb-8">
            The page you are looking for does not exist.
          </p>
          <NeuButton variant="primary" size="md" onclick="window.history.back()">
            Go Back
          </NeuButton>
        </div>
      </section>
    </main>
  );
};

export default ErrorPage;\n"