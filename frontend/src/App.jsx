import { Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { useAuth } from './context/useAuth';
import { workspacePath } from './lib/auth-routing';
import { lazyRoute } from './lib/lazy-route';
import { P } from './lib/permissions';
import { requirementFor } from './portal/navigation';
import { RequireAuth, SessionExpiryWatcher } from './routes/guards';
import { hashTarget, RETIRED_REDIRECTS } from './routes/redirects';
import { SiteProvider } from './site/SiteProvider';
import SiteLayout from './site/SiteLayout';
import HomePage from './site/pages/HomePage';
import { ErrorBoundary, LoadingState, PageCrash, ToastProvider } from './ui';

const GalleryPage = lazyRoute(() => import('./site/pages/GalleryPage'));
const NewsPage = lazyRoute(() => import('./site/pages/NewsPage'));
const NewsReportsPage = lazyRoute(() => import('./site/pages/NewsReportsPage'));
const NewsReportPage = lazyRoute(() => import('./site/pages/NewsReportPage'));
const NewsArticlePage = lazyRoute(() => import('./site/pages/NewsArticlePage'));
const ContactPage = lazyRoute(() => import('./site/pages/ContactPage'));
const NotFoundPage = lazyRoute(() => import('./site/pages/NotFoundPage'));
const LoginPage = lazyRoute(() => import('./auth/LoginPage'));
const ForgotPasswordPage = lazyRoute(() => import('./auth/ForgotPasswordPage'));
const ResetPasswordPage = lazyRoute(() => import('./auth/ResetPasswordPage'));
const ChangePasswordPage = lazyRoute(() => import('./auth/ChangePasswordPage'));
const UnauthorizedPage = lazyRoute(() => import('./auth/StatusPages').then((m) => ({ default: m.UnauthorizedPage })));
const SessionExpiredPage = lazyRoute(() => import('./auth/StatusPages').then((m) => ({ default: m.SessionExpiredPage })));
const ContactEnquiriesPage = lazyRoute(() => import('./portal/admin/ContactEnquiriesPage'));
const StudentSettingsPage = lazyRoute(() => import('./portal/student/StudentSettingsPage'));
const StudentWorkspacePage = lazyRoute(() => import('./portal/student/StudentWorkspacePage'));
const AdminWorkspacePage = lazyRoute(() => import('./portal/admin/AdminWorkspacePage'));

const StudentDashboardPage = lazyRoute(() => import('./portal/student/StudentDashboardPage'));
const StudentProfilePage = lazyRoute(() => import('./portal/student/StudentProfilePage'));
const StudentAchievementsPage = lazyRoute(() => import('./portal/student/StudentAchievementsPage'));
const StudentAssessmentsPage = lazyRoute(() => import('./portal/student/StudentAssessmentsPage'));
const AssessmentDetailPage = lazyRoute(() => import('./portal/student/AssessmentDetailPage'));
const ExamPage = lazyRoute(() => import('./portal/student/exam/ExamPage'));
const AttemptResultPage = lazyRoute(() => import('./portal/student/AttemptResultPage'));
const HistoryPage = lazyRoute(() => import('./portal/student/HistoryPage'));
const InboxPage = lazyRoute(() => import('./portal/InboxPage'));
const PortalShell = lazyRoute(() => import('./portal/PortalShell'));

// Existing portal pages (some still on legacy /api endpoints, rendered inside the new PortalShell).
const CommunityPage = lazyRoute(() => import('./pages/CommunityPage'));
const CommunityPostPage = lazyRoute(() => import('./pages/CommunityPostPage'));
const NotificationsAdminPage = lazyRoute(() => import('./portal/admin/NotificationsAdminPage'));
const AdminDashboardPage = lazyRoute(() => import('./pages/AdminDashboardPage'));
const SystemHealthPage = lazyRoute(() => import('./portal/admin/SystemHealthPage'));
const AuditLogsPage = lazyRoute(() => import('./portal/admin/AuditLogsPage'));
const MediaLibraryPage = lazyRoute(() => import('./portal/admin/MediaLibraryPage'));
const SettingsPage = lazyRoute(() => import('./portal/admin/SettingsPage'));
const AdminContentPage = lazyRoute(() => import('./pages/AdminContentPage'));
const AdminCatalogPage = lazyRoute(() => import('./pages/AdminCatalogPage'));
const AdminNewsPage = lazyRoute(() => import('./pages/AdminNewsPage'));
const StudentsPage = lazyRoute(() => import('./portal/admin/StudentsPage'));
const QuestionBanksPage = lazyRoute(() => import('./portal/admin/QuestionBanksPage'));
const AssessmentsPage = lazyRoute(() => import('./portal/admin/AssessmentsPage'));
const AssessmentWizard = lazyRoute(() => import('./portal/admin/AssessmentWizard'));
const LiveMonitoringPage = lazyRoute(() => import('./portal/admin/LiveMonitoringPage'));
const ReviewPages = lazyRoute(() => import('./portal/admin/ReviewPages'));
const AnalyticsPage = lazyRoute(() => import('./portal/admin/AnalyticsPage'));
const BackupsPage = lazyRoute(() => import('./portal/admin/BackupsPage'));
const AdminModerationPage = lazyRoute(() => import('./pages/AdminModerationPage'));
const StaffAccountsPage = lazyRoute(() => import('./portal/admin/StaffAccountsPage'));
const RolesPage = lazyRoute(() => import('./portal/admin/RolesPage'));

function DashboardRedirect() {
  const { session, loading } = useAuth();
  if (loading) return null;
  return <Navigate to={session ? workspacePath(session) : '/login'} replace />;
}

/** Old assessment URLs (pre-v1 engine) → their v1 equivalents. */
function LegacyRedirect({ to }) {
  const params = useParams();
  return <Navigate to={to(Object.fromEntries(Object.entries(params).map(([key, value]) => [key, encodeURIComponent(value)])))} replace />;
}

/** /news/category/:slug → the news page filtered by that category (the query string is the canonical form). */
function NewsCategoryRedirect({ base }) {
  const { slug = '' } = useParams();
  return <Navigate to={`${base}?category=${encodeURIComponent(slug)}`} replace />;
}

function NotificationsRedirect() {
  const { session, loading } = useAuth();
  if (loading) return null;
  if (!session) return <Navigate to="/login" replace />;
  return <Navigate to={session.role === 'admin' ? '/admin/inbox' : '/student/notifications'} replace />;
}

const student = (element) => <RequireAuth role="student">{element}</RequireAuth>;
const admin = (path, element, permission = requirementFor(path)) => <RequireAuth role="admin" permission={permission}>{element}</RequireAuth>;

export function AppRoutes() {
  const { pathname } = useLocation();
  // A render error or a page chunk that fails to load shows a Reload message instead of a blank app; moving to
  // another address clears it.
  return <>
    <SessionExpiryWatcher />
    <ErrorBoundary resetKey={pathname} fallback={<PageCrash />}>
    <Suspense fallback={<div className="grid min-h-[50svh] place-items-center"><LoadingState label="Loading page…" /></div>}>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<HomePage />} />
          <Route path="/gallery" element={<GalleryPage />} />
          <Route path="/news" element={<NewsPage />} />
          <Route path="/news/reports" element={<NewsReportsPage />} />
          <Route path="/news/reports/:slug" element={<NewsReportPage />} />
          <Route path="/news/article/:id" element={<NewsArticlePage />} />
          <Route path="/news/category/:slug" element={<NewsCategoryRedirect base="/news" />} />
          <Route path="/news/archive" element={<Navigate to="/news?view=archive" replace />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/unauthorized" element={<UnauthorizedPage />} />
          <Route path="/session-expired" element={<SessionExpiredPage />} />
          <Route path="/chat" element={<Navigate to="/" replace state={{ openChat: true }} />} />
          {Object.entries(RETIRED_REDIRECTS).map(([from, to]) => <Route key={from} path={from} element={<Navigate to={hashTarget(to)} replace />} />)}
          <Route path="*" element={<NotFoundPage />} />
        </Route>

        <Route path="/login" element={<LoginPage />} />
        <Route path="/admin/login" element={<Navigate to="/login" replace />} />
        <Route path="/student/login" element={<Navigate to="/login" replace />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/change-password" element={<RequireAuth><ChangePasswordPage /></RequireAuth>} />
        <Route path="/dashboard" element={<DashboardRedirect />} />
        <Route path="/notifications" element={<NotificationsRedirect />} />

        <Route path="/student" element={<Navigate to="/student/dashboard" replace />} />
        <Route path="/student/dashboard" element={student(<StudentDashboardPage />)} />
        <Route path="/student/explore" element={student(<StudentWorkspacePage section="explore" />)} />
        <Route path="/student/account" element={student(<StudentWorkspacePage section="account" />)} />
        <Route path="/student/profile" element={student(<StudentProfilePage />)} />
        <Route path="/student/assessments" element={student(<StudentAssessmentsPage />)} />
        <Route path="/student/assessments/:assessmentId" element={student(<AssessmentDetailPage />)} />
        <Route path="/student/attempts/:attemptId" element={student(<ExamPage />)} />
        <Route path="/student/attempts/:attemptId/result" element={student(<AttemptResultPage />)} />
        <Route path="/student/assessments/:assessmentId/instructions" element={<LegacyRedirect to={(params) => `/student/assessments/${params.assessmentId}`} />} />
        <Route path="/student/assessments/attempt/:attemptId" element={<LegacyRedirect to={(params) => `/student/attempts/${params.attemptId}`} />} />
        <Route path="/student/assessments/attempt/:attemptId/results" element={<LegacyRedirect to={(params) => `/student/attempts/${params.attemptId}/result`} />} />
        <Route path="/student/history" element={student(<HistoryPage />)} />
        <Route path="/student/community" element={student(<CommunityPage />)} />
        <Route path="/student/community/posts/:postId" element={student(<CommunityPostPage />)} />
        <Route path="/student/news" element={student(<PortalShell section="News"><NewsPage portal /></PortalShell>)} />
        <Route path="/student/news/reports" element={student(<PortalShell section="News"><NewsReportsPage portal /></PortalShell>)} />
        <Route path="/student/news/reports/:slug" element={student(<PortalShell section="News"><NewsReportPage portal /></PortalShell>)} />
        <Route path="/student/news/article/:id" element={student(<PortalShell section="News"><NewsArticlePage portal /></PortalShell>)} />
        <Route path="/student/news/category/:slug" element={student(<NewsCategoryRedirect base="/student/news" />)} />
        <Route path="/student/gallery" element={student(<PortalShell section="Gallery"><GalleryPage portal /></PortalShell>)} />
        <Route path="/student/achievements" element={student(<StudentAchievementsPage />)} />
        <Route path="/student/notifications" element={student(<InboxPage />)} />
        <Route path="/student/settings" element={student(<StudentSettingsPage />)} />
        <Route path="/student/members/*" element={student(<Navigate to="/student/dashboard" replace />)} />

        <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="/admin/dashboard" element={admin('/admin/dashboard', <AdminDashboardPage />)} />
        <Route path="/admin/assessment-center" element={admin('/admin/assessment-center', <AdminWorkspacePage section="assessments" />)} />
        <Route path="/admin/website-management" element={admin('/admin/website-management', <AdminWorkspacePage section="website" />)} />
        <Route path="/admin/communications" element={admin('/admin/communications', <AdminWorkspacePage section="communications" />)} />
        <Route path="/admin/administration" element={admin('/admin/administration', <AdminWorkspacePage section="administration" />)} />
        <Route path="/admin/system-health" element={admin('/admin/system-health', <SystemHealthPage />)} />
        <Route path="/admin/content" element={admin('/admin/content', <AdminContentPage />)} />
        <Route path="/admin/events" element={admin('/admin/events', <AdminContentPage pageKey="events" contentType="event" pageTitle="Events" />)} />
        <Route path="/admin/projects" element={admin('/admin/projects', <AdminContentPage pageKey="about" contentType="project" sectionKey="projects" pageTitle="Projects" />)} />
        <Route path="/admin/gallery" element={admin('/admin/gallery', <AdminCatalogPage kind="gallery" />)} />
        <Route path="/admin/achievements" element={admin('/admin/achievements', <AdminCatalogPage kind="achievements" />)} />
        <Route path="/admin/news" element={admin('/admin/news', <AdminNewsPage />)} />
        <Route path="/admin/news/:tab" element={admin('/admin/news', <AdminNewsPage />)} />
        <Route path="/admin/announcements" element={admin('/admin/announcements', <AdminContentPage pageKey="home" contentType="announcement" pageTitle="Announcements" />)} />
        <Route path="/admin/contact-enquiries" element={admin('/admin/contact-enquiries', <ContactEnquiriesPage />)} />
        <Route path="/admin/students" element={admin('/admin/students', <StudentsPage />)} />
        <Route path="/admin/question-banks" element={admin('/admin/question-banks', <QuestionBanksPage />)} />
        <Route path="/admin/question-banks/:bankId" element={admin('/admin/question-banks', <QuestionBanksPage />)} />
        <Route path="/admin/assessments" element={admin('/admin/assessments', <AssessmentsPage />)} />
        <Route path="/admin/assessments/new" element={admin('/admin/assessments', <AssessmentWizard />, [P.ASSESS_MANAGE])} />
        <Route path="/admin/assessments/:assessmentId/edit" element={admin('/admin/assessments', <AssessmentWizard />, [P.ASSESS_MANAGE])} />
        <Route path="/admin/live-monitoring" element={admin('/admin/live-monitoring', <LiveMonitoringPage />)} />
        <Route path="/admin/live-monitoring/:assessmentId" element={admin('/admin/live-monitoring', <LiveMonitoringPage />)} />
        <Route path="/admin/assessment-review" element={admin('/admin/assessment-review', <ReviewPages />)} />
        <Route path="/admin/assessment-review/attempt/:attemptId" element={admin('/admin/assessment-review', <ReviewPages />)} />
        <Route path="/admin/assessment-review/:assessmentId" element={admin('/admin/assessment-review', <ReviewPages />)} />
        <Route path="/admin/analytics" element={admin('/admin/analytics', <AnalyticsPage />)} />
        <Route path="/admin/analytics/:assessmentId" element={admin('/admin/analytics', <AnalyticsPage />)} />
        <Route path="/admin/moderation" element={admin('/admin/moderation', <AdminModerationPage />)} />
        <Route path="/admin/community" element={admin('/admin/moderation', <CommunityPage />, [P.MODERATE])} />
        <Route path="/admin/community/posts/:postId" element={admin('/admin/moderation', <CommunityPostPage />, [P.MODERATE])} />
        <Route path="/admin/notifications" element={admin('/admin/notifications', <NotificationsAdminPage />)} />
        <Route path="/admin/inbox" element={admin('/admin/inbox', <InboxPage />)} />
        <Route path="/admin/accounts" element={admin('/admin/accounts', <StaffAccountsPage />)} />
        <Route path="/admin/roles" element={admin('/admin/roles', <RolesPage />)} />
        <Route path="/admin/audit-logs" element={admin('/admin/audit-logs', <AuditLogsPage />)} />
        <Route path="/admin/media" element={admin('/admin/media', <MediaLibraryPage />)} />
        <Route path="/admin/settings" element={admin('/admin/settings', <SettingsPage />)} />
        <Route path="/admin/backups" element={admin('/admin/backups', <BackupsPage />)} />
        <Route path="/admin/admins" element={<Navigate to="/admin/accounts" replace />} />
        <Route path="/admin/activity" element={<Navigate to="/admin/audit-logs" replace />} />
        <Route path="/admin/files" element={<Navigate to="/admin/media" replace />} />
        <Route path="/admin/contact" element={<Navigate to="/admin/contact-enquiries" replace />} />
        <Route path="/admin/*" element={admin('/admin/dashboard', <Navigate to="/not-found" replace />)} />
      </Routes>
    </Suspense>
    </ErrorBoundary>
  </>;
}

export default function App() {
  return <ThemeProvider>
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <SiteProvider>
          <ToastProvider>
            <BrowserRouter><AppRoutes /></BrowserRouter>
          </ToastProvider>
        </SiteProvider>
      </AuthProvider>
    </MotionConfig>
  </ThemeProvider>;
}
