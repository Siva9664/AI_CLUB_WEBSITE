import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { useAuth } from './context/useAuth';
import Navbar from './components/Navbar';
import SiteAnnouncement from './components/SiteAnnouncement';
import ProtectedRoute from './components/ProtectedRoute';
import { MessageSquare } from 'lucide-react';
import { usePublicSettings } from './lib/useCms';
import { PERMISSIONS } from '../../shared/permissions';
import { workspacePath } from './lib/auth-routing';

const HomePage = lazy(() => import('./pages/HomePage'));
const ChatPanel = lazy(() => import('./pages/HomePage').then((page) => ({ default: page.ChatPanel })));
const GalleryPage = lazy(() => import('./pages/GalleryPage'));
const StudentAchievementsPage = lazy(() => import('./pages/StudentAchievementsPage'));
const StudentNewsPage = lazy(() => import('./pages/StudentNewsPage'));
const StudentGalleryPage = lazy(() => import('./pages/StudentGalleryPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const NewsPage = lazy(() => import('./pages/NewsPage'));
const ChatPage = lazy(() => import('./pages/ChatPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const ChangePasswordPage = lazy(() => import('./pages/ChangePasswordPage'));
const StudentDashboardPage = lazy(() => import('./pages/StudentDashboardPage'));
const StudentProfilePage = lazy(() => import('./pages/StudentProfilePage'));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage'));
const AdminAnalyticsPage = lazy(() => import('./pages/AdminAnalyticsPage'));
const AdminAnalyticsDetailPage = lazy(() => import('./pages/AdminAnalyticsPage').then((page) => ({ default: page.AdminAnalyticsDetailPage })));
const AdminAssessmentReviewPage = lazy(() => import('./pages/AdminAssessmentReviewPage'));
const AdminAssessmentAttemptReviewPage = lazy(() => import('./pages/AdminAssessmentReviewPage').then((page) => ({ default: page.AdminAssessmentAttemptReviewPage })));
const AdminStudentPerformancePage = lazy(() => import('./pages/AdminAssessmentReviewPage').then((page) => ({ default: page.AdminStudentPerformancePage })));
const AdminStudentsPage = lazy(() => import('./pages/AdminStudentsPage'));
const AdminAssessmentsPage = lazy(() => import('./pages/AdminAssessmentsPage'));
const StudentAssessmentsPage = lazy(() => import('./pages/StudentAssessmentsPage'));
const StudentAssessmentAttemptPage = lazy(() => import('./pages/StudentAssessmentsPage').then((page) => ({ default: page.StudentAssessmentAttemptPage })));
const StudentAssessmentInstructionsPage = lazy(() => import('./pages/StudentAssessmentsPage').then((page) => ({ default: page.StudentAssessmentInstructionsPage })));
const StudentAssessmentResultsPage = lazy(() => import('./pages/StudentAssessmentsPage').then((page) => ({ default: page.StudentAssessmentResultsPage })));
const CommunityPage = lazy(() => import('./pages/CommunityPage'));
const CommunityPostPage = lazy(() => import('./pages/CommunityPostPage'));
const AdminModerationPage = lazy(() => import('./pages/AdminModerationPage'));
const AdminNewsPage = lazy(() => import('./pages/AdminNewsPage'));
const AdminCatalogPage = lazy(() => import('./pages/AdminCatalogPage'));
const AdminOperationsPage = lazy(() => import('./pages/AdminOperationsPage'));
const AdminAccountsPage = lazy(() => import('./pages/AdminAccountsPage'));
const AdminContentPage = lazy(() => import('./pages/AdminContentPage'));
const PublicCollectionsPage = lazy(() => import('./pages/PublicCollectionsPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top:0, behavior:'auto' }); }, [pathname]);
  return null;
}

function DashboardRedirect() {
  const { session, loading } = useAuth();
  if (loading) return null;
  if (!session) return <Navigate to="/login" replace />;
  return <Navigate to={workspacePath(session)} replace />;
}

function AppRoutes() {
  const { pathname } = useLocation();
  const { session } = useAuth();
  const settings=usePublicSettings();
  const [chatOpen,setChatOpen] = useState(false);
  const [pandaFailed,setPandaFailed] = useState(false);
  useEffect(() => {
    const openChat=()=>setChatOpen(true);
    window.addEventListener('aiclub:open-chat',openChat);
    return ()=>window.removeEventListener('aiclub:open-chat',openChat);
  },[]);
  const standalone = pathname === '/notifications' || pathname === '/login' || pathname === '/forgot-password' || pathname === '/change-password' || pathname.startsWith('/admin') || pathname.startsWith('/student');
  const maintenance = settings['maintenance.enabled'] === true && session?.role !== 'admin';
  // Keep workspace layouts untouched, but allow the same chat launcher on authenticated role-matched routes.
  const canChatInWorkspace = !session?.must_change_password && (
    (pathname.startsWith('/student/') && session?.role === 'student') ||
    (pathname.startsWith('/admin/') && pathname !== '/admin/login' && session?.role === 'admin')
  );
  const showChat = (!standalone || canChatInWorkspace) && !maintenance;

  return <>
    {!standalone && !maintenance && <><Navbar/><SiteAnnouncement/></>}
    <ScrollToTop />
    {showChat && <>
      <button className={canChatInWorkspace ? "ai-panda-launcher ai-panda-launcher--workspace" : "ai-panda-launcher"} type="button"
        aria-label={chatOpen?'Close AI chat':'Open AI chat'}
        aria-expanded={chatOpen}
        aria-controls="site-ai-chat-panel"
        onClick={()=>setChatOpen(open=>!open)}>
        {pandaFailed && <MessageSquare className="ai-panda-launcher__fallback" aria-hidden="true" size={32}/>}
        <picture>
          <source srcSet="/p.webp" type="image/webp" />
          <img src="/images/panda-chatbot.gif" alt="" aria-hidden="true" width="175" height="175"
            hidden={pandaFailed} onError={()=>setPandaFailed(true)} />
        </picture>
      </button>
      <Suspense fallback={null}><ChatPanel open={chatOpen} onClose={()=>setChatOpen(false)}/></Suspense>
    </>}
    {maintenance ? (
      <main className="public-maintenance">
        <span>AI CLUB · SRI SHAKTHI</span>
        <h1>We’ll be back soon.</h1>
        <p>The website is temporarily being updated. Please check back shortly.</p>
        {settings['contact.email'] && <a href={`mailto:${settings['contact.email']}`}>{settings['contact.email']}</a>}
      </main>
    ) : (
      <Suspense fallback={<div className="app-route-loading" role="status" aria-live="polite">Loading page…</div>}>
        <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/gallery" element={<GalleryPage />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="/events" element={<PublicCollectionsPage kind="events" />} />
      <Route path="/achievements" element={<PublicCollectionsPage kind="achievements" />} />
      <Route path="/guests" element={<PublicCollectionsPage kind="guests" />} />
      <Route path="/contact" element={<PublicCollectionsPage kind="contact" />} />
      <Route path="/news" element={<NewsPage />} />
      <Route path="/chat" element={<ChatPage />} />
      <Route path="/assessment" element={<Navigate to="/" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/admin/login" element={<Navigate to="/login" replace />} />
      <Route path="/forgot-password" element={<Navigate to="/login" replace />} />
      <Route path="/change-password" element={<ProtectedRoute><ChangePasswordPage /></ProtectedRoute>} />
      <Route path="/dashboard" element={<DashboardRedirect />} />
      <Route path="/notifications" element={<ProtectedRoute><NotificationsPage /></ProtectedRoute>} />
      <Route path="/student/dashboard" element={<ProtectedRoute role="student"><StudentDashboardPage /></ProtectedRoute>} />
      <Route path="/student/achievements" element={<ProtectedRoute role="student"><StudentAchievementsPage /></ProtectedRoute>} />
      <Route path="/student/gallery" element={<ProtectedRoute role="student"><StudentGalleryPage /></ProtectedRoute>} />
      <Route path="/student/news" element={<ProtectedRoute role="student"><StudentNewsPage /></ProtectedRoute>} />
      <Route path="/student/profile" element={<ProtectedRoute role="student"><StudentProfilePage /></ProtectedRoute>} />
      <Route path="/student/members/*" element={<ProtectedRoute role="student"><Navigate to="/student/dashboard" replace /></ProtectedRoute>} />
      <Route path="/student/assessments" element={<ProtectedRoute role="student"><StudentAssessmentsPage /></ProtectedRoute>} />
      <Route path="/student/assessments/attempt/:attemptId" element={<ProtectedRoute role="student"><StudentAssessmentAttemptPage /></ProtectedRoute>} />
      <Route path="/student/community" element={<ProtectedRoute role="student"><CommunityPage /></ProtectedRoute>} />
      <Route path="/student/community/posts/:postId" element={<ProtectedRoute role="student"><CommunityPostPage /></ProtectedRoute>} />
      <Route path="/admin/community" element={<ProtectedRoute role="admin"><CommunityPage /></ProtectedRoute>} />
      <Route path="/admin/community/posts/:postId" element={<ProtectedRoute role="admin"><CommunityPostPage /></ProtectedRoute>} />
      <Route path="/admin/moderation" element={<ProtectedRoute role="admin" permission={PERMISSIONS.MODERATE_COMMUNITY}><AdminModerationPage /></ProtectedRoute>} />
      <Route path="/admin/dashboard" element={<ProtectedRoute role="admin"><AdminDashboardPage /></ProtectedRoute>} />
      <Route path="/admin/system-health" element={<ProtectedRoute role="admin"><AdminOperationsPage mode="health" /></ProtectedRoute>} />
      <Route path="/admin/content" element={<ProtectedRoute role="admin" permission={[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS]}><AdminContentPage /></ProtectedRoute>} />
      <Route path="/admin/events" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_SITE}><AdminContentPage pageKey="events" contentType="event" pageTitle="Events" /></ProtectedRoute>} />
      <Route path="/admin/projects" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_SITE}><AdminContentPage pageKey="about" contentType="project" sectionKey="projects" pageTitle="Projects in About" /></ProtectedRoute>} />
      <Route path="/admin/announcements" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_SITE}><AdminContentPage pageKey="home" contentType="announcement" pageTitle="Announcements" /></ProtectedRoute>} />
      <Route path="/admin/contact" element={<ProtectedRoute role="admin" permission={PERMISSIONS.MANAGE_SETTINGS}><AdminOperationsPage mode="settings" initialTab="Contact" /></ProtectedRoute>} />
      <Route path="/admin/website-preview" element={<ProtectedRoute role="admin" permission={[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS]}><AdminContentPage pageTitle="Website preview" previewOnly /></ProtectedRoute>} />
      <Route path="/admin/gallery" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_GALLERY}><AdminCatalogPage kind="gallery" /></ProtectedRoute>} />
      <Route path="/admin/achievements" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_SITE}><AdminCatalogPage kind="achievements" /></ProtectedRoute>} />
      <Route path="/admin/guests" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_SITE}><AdminCatalogPage kind="guests" /></ProtectedRoute>} />
      <Route path="/admin/files" element={<ProtectedRoute role="admin" permission={[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS]}><AdminOperationsPage mode="files" /></ProtectedRoute>} />
      <Route path="/admin/settings" element={<ProtectedRoute role="admin" permission={PERMISSIONS.MANAGE_SETTINGS}><AdminOperationsPage mode="settings" /></ProtectedRoute>} />
      <Route path="/admin/navigation-footer" element={<ProtectedRoute role="admin" permission={PERMISSIONS.MANAGE_SETTINGS}><AdminOperationsPage mode="settings" initialTab="Navigation and Footer" /></ProtectedRoute>} />
      <Route path="/admin/activity" element={<ProtectedRoute role="admin" permission={PERMISSIONS.READ_AUDIT}><AdminOperationsPage mode="activity" /></ProtectedRoute>} />
      <Route path="/admin/admins" element={<ProtectedRoute role="admin" permission={PERMISSIONS.SUPER_ADMIN}><AdminAccountsPage /></ProtectedRoute>} />
      <Route path="/admin/roles" element={<ProtectedRoute role="admin" permission={PERMISSIONS.SUPER_ADMIN}><AdminAccountsPage rolesOnly /></ProtectedRoute>} />
      <Route path="/admin/news" element={<ProtectedRoute role="admin" permission={PERMISSIONS.CONTENT_NEWS}><AdminNewsPage /></ProtectedRoute>} />
      <Route path="/admin/students" element={<ProtectedRoute role="admin" permission={PERMISSIONS.MANAGE_STUDENTS}><AdminStudentsPage /></ProtectedRoute>} />
      <Route path="/admin/assessments" element={<ProtectedRoute role="admin"><AdminAssessmentsPage /></ProtectedRoute>} />
      <Route path="/student/assessments/:id/instructions" element={<ProtectedRoute role="student"><StudentAssessmentInstructionsPage /></ProtectedRoute>} />
      <Route path="/student/assessments/attempt/:attemptId/results" element={<ProtectedRoute role="student"><StudentAssessmentResultsPage /></ProtectedRoute>} />
      <Route path="/admin/analytics" element={<ProtectedRoute role="admin"><AdminAnalyticsPage /></ProtectedRoute>} />
      <Route path="/admin/analytics/:kind/:id" element={<ProtectedRoute role="admin"><AdminAnalyticsDetailPage /></ProtectedRoute>} />
      <Route path="/admin/assessment-review" element={<ProtectedRoute role="admin"><AdminAssessmentReviewPage /></ProtectedRoute>} />
      <Route path="/admin/assessment-review/attempt/:attemptId" element={<ProtectedRoute role="admin"><AdminAssessmentAttemptReviewPage /></ProtectedRoute>} />
      <Route path="/admin/assessment-review/student/:studentId" element={<ProtectedRoute role="admin"><AdminStudentPerformancePage /></ProtectedRoute>} />
      <Route path="*" element={<HomePage />} />
        </Routes>
      </Suspense>
    )}
  </>;
}

export default function App() {
  return <ThemeProvider><AuthProvider><BrowserRouter><AppRoutes /></BrowserRouter></AuthProvider></ThemeProvider>;
}
