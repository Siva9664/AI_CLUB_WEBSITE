import React from 'react';
import { GlassCard } from '@design-system';
import { NeuButton } from '@design-system';
import { NeuInput } from '@design-system';
import { Badge } from '@design-system';
import { DataTable } from '@design-system';
import { Form } from '@design-system';
import { Skeleton } from '@design-system';
import './AssessmentDashboardPage.css';

/* ==========================================================================
   AssessmentDashboardPage — AI Club Website
   Administrator assessment management dashboard
   ========================================================================== */

const AssessmentDashboardProps = {
  assessments: [],
  loading: false,
  error: undefined,
  onCreate: undefined,
  onEdit: undefined,
  onDelete: undefined,
  className: undefined,
}

/* ==========================================================================
   AssessmentDashboardPage — RENDER
   ========================================================================== */

export const AssessmentDashboardPage = React.FC = ({
  assessments,
  loading = false,
  error,
  onCreate,
  onEdit,
  onDelete,
  className,
}) => {
  const columns = ['Name', 'Questions', 'Difficulty', 'Marks', 'Status', 'Actions'];
  const rows = assessments?.map((assessment) => [
    assessment.title,
    assessment.questionCount,
    assessment.difficulty,
    assessment.totalMarks,
    assessment.isPublished ? 'Published' : 'Draft',
    /* Actions */ null,
  ]) || [];

  return (
    <main className="min-h-screen bg-background text-text-primary">
      <nav className="fixed top-0 left-0 right-0 z-10 backdrop-blur-xl bg-[rgba(5,6,10,0.6)] border-b border-glass/40 glass-shadow">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <svg className="w-6 h-6 text-cyan-400" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
            </svg>
            <span className="text-xl font-bold text-text-primary">AI Club</span>
          </div>
          <div className="flex items-center gap-4">
            <NeuButton variant="primary" onClick={onCreate}>
              Create Assessment
            </NeuButton>
          </div>
        </div>
      </nav>

      <div class="pt-20 pb-12 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {error && (
          <GlassCard className="p-6 mb-6">
            <h3 className="text-xl font-bold text-text-danger">Error</h3>
            <p className="text-text-muted mt-2">{error}</p>
          </GlassCard>
        )}

        {loading && (
          <Skeleton className="h-96" />
        )}

        {!loading && assessments && assessments.length === 0 && (
          <GlassCard className="p-8 text-center">
            <h3 className="text-2xl font-bold text-text-primary mb-4">No Assessments</h3>
            <p className="text-text-muted mb-6">
              Create your first assessment to get started.
            </p>
            <NeuButton variant="primary" onClick={onCreate}>
              Create First Assessment
            </NeuButton>
          </GlassCard>
        )}

 {!loading && assessments && assessments.length > 0 && (
        <GlassCard className="p-6 mb-6">
          <h2 className="text-2xl font-bold text-text-primary mb-4">Assessment Dashboard</h2>
          <p className="text-text-muted mb-6">
            Manage and conduct assessments for students.
          </p>
          <DataTable
            columns={columns}
            rows={rows}
            selectable
            onSelect={() => {}}
          />
        </GlassCard>

        <GlassCard className="p-6">
          <h2 className="text-2xl font-bold text-text-primary mb-4">Create New Assessment</h2>
          <Form onSubmit={() => {}}>
            <NeuInput
              placeholder="Assessment title"
              placeholder="e.g., Fall 2024 Midterm"
              onChange={() => {}}
            />
            <NeuInput
              placeholder="Total questions"
              type="number"
              onChange={() => {}}
            />
            <NeuInput
              placeholder="Maximum marks"
              type="number"
              onChange={() => {}}
            />
            <NeuSelect
              placeholder="Difficulty"
              options={['Easy', 'Medium', 'Hard']}
              onChange={() => {}}
            />
            <NeuButton variant="primary" type="submit">
              Create Assessment
            </NeuButton>
          </Form>
        </GlassCard>
      )}
    </main>
  );
};

/* ==========================================================================
   AssessmentDashboardPage — CSS
   ========================================================================== */

export default AssessmentDashboardPage.CSS = `
/* Assessment dashboard specific styles */
`;