import React from 'react';
import { GlassCard } from '../GlassCard/GlassCard';
import { NeuButton } from '../NeuButton/NeuButton';
import { NeuInput } from '../NeuInput/NeuInput';
import { NeuToggle } from '../NeuToggle/NeuToggle';
import { NeuTabs } from '../NeuTabs/NeuTabs';
import { NeuSlider } from '../NeuSlider/NeuSlider';
import { NeuIconButton } from '../NeuIconButton/NeuIconButton';
import { Modal } from '../Modal/Modal';
import { Toast } from '../Toast/Toast';
import { Avatar } from '../Avatar/Avatar';
import { Drawer } from '../Drawer/Drawer';
import { Tooltip } from '../Tooltip/Tooltip';
import { Badge } from '../Badge/Badge';
import { DataTable } from '../DataTable/DataTable';
import { Form } from '../Form/Form';
import { Skeleton } from '../Skeleton/Skeleton';
import { EmptyState } from '../EmptyState/EmptyState';
import { ErrorState } from '../ErrorState/ErrorState';

/* ==========================================================================
   DesignSystemPage — AI Club Website
   A showcase page for all design system components
   ========================================================================== */

const components = [
  {
    name: 'GlassCard',
    Component: GlassCard,
    description: 'Glassmorphism card with hover effects',
  },
  {
    name: 'NeuButton',
    Component: NeuButton,
    description: 'Neumorphic button with variants',
  },
  {
    name: 'NeuInput',
    Component: NeuInput,
    description: 'Neumorphic input field',
  },
  {
    name: 'NeuToggle',
    Component: NeuToggle,
    description: 'Neumorphic toggle/switch',
  },
  {
    name: 'NeuTabs',
    Component: NeuTabs,
    description: 'Neumorphic tabs',
  },
  {
    name: 'NeuSlider',
    Component: NeuSlider,
    description: 'Neumorphic slider',
  },
  {
    name: 'NeuIconButton',
    Component: NeuIconButton,
    description: 'Neumorphic icon button',
  },
  {
    name: 'Modal',
    Component: Modal,
    description: 'Glassmorphism modal dialog',
  },
  {
    name: 'Toast',
    Component: Toast,
    description: 'Transient notification toast',
  },
  {
    name: 'Avatar',
    Component: Avatar,
    description: 'Circular/square avatar',
  },
  {
    name: 'Drawer',
    Component: Drawer,
    description: 'Glassmorphism side drawer',
  },
  {
    name: 'Tooltip',
    Component: Tooltip,
    description: 'Accessible tooltip',
  },
  {
    name: 'Badge',
    Component: Badge,
    description: 'Categorization badge',
  },
  {
    name: 'DataTable',
    Component: DataTable,
    description: 'Responsive data table',
  },
  {
    name: 'Form',
    Component: Form,
    description: 'Reusable form component',
  },
  {
    name: 'Skeleton',
    Component: Skeleton,
    description: 'Skeleton loader placeholder',
  },
  {
    name: 'EmptyState',
    Component: EmptyState,
    description: 'Empty state with illustration',
  },
  {
    name: 'ErrorState',
    Component: ErrorState,
    description: 'Error page (404/500)',
  },
];

export const DesignSystemPage React.FC = () => {
;
  return (
    <main className="min-h-screen bg-background text-text-primary p-8">
      <header className="mb-8">
        <h1 className="text-4xl font-bold text-text-primary mb-4">
          AI Club Design System
        </h1>
        <p className="text-text-muted">
          A comprehensive collection of reusable components for the AI Club website.
        </p>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        {components.map((comp) => (
          <GlassCard key={comp.name} className="p-4">
            <h3 className="text-semibold text-text-primary mb-2">
              {comp.name}
            </h3>
            <p className="text-text-muted text-sm mb-4">
              {comp.description}
            </p>
            <NeuButton variant="secondary" size="sm">
              View
            </NeuButton>
          </GlassCard>
        ))}
      </div>
    </main>
  );
};

/* ==========================================================================
   DesignSystemPage — CSS
   ========================================================================== */

export default DesignSystemPage.CSS = `
/* No additional styles needed — components have their own CSS */
`;