# API_ENDPOINT_AUDIT.md

[
  {
    "file": ".railway/railway.ts",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 0
  },
  {
    "file": "server/analytics-reports.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "server/app.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 4,
    "functions": 1
  },
  {
    "file": "server/assessment-analytics.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 30,
    "functions": 4
  },
  {
    "file": "server/assessment-assignment.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 30,
    "functions": 8
  },
  {
    "file": "server/assessment-evaluations.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 48,
    "functions": 11
  },
  {
    "file": "server/assessment-question-types.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "server/assessment-store.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 19,
    "functions": 10
  },
  {
    "file": "server/auth.js",
    "endpoints": [],
    "authChecks": 8,
    "sqlCalls": 4,
    "functions": 9
  },
  {
    "file": "server/community-backup.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 3
  },
  {
    "file": "server/community-events.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "server/community-media.js",
    "endpoints": [],
    "authChecks": 7,
    "sqlCalls": 7,
    "functions": 5
  },
  {
    "file": "server/community.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 14
  },
  {
    "file": "server/config.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "server/csrf.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 4
  },
  {
    "file": "server/db.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 0
  },
  {
    "file": "server/image-security.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "server/index.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/migrations/pg-runner.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 10,
    "functions": 3
  },
  {
    "file": "server/migrations/runner.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 6,
    "functions": 8
  },
  {
    "file": "server/news/catalog.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/news/fetch.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 2
  },
  {
    "file": "server/news/normalize.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "server/news/routes.js",
    "endpoints": [],
    "authChecks": 9,
    "sqlCalls": 25,
    "functions": 2
  },
  {
    "file": "server/news/scheduler.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 0
  },
  {
    "file": "server/news/service.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 10,
    "functions": 5
  },
  {
    "file": "server/notifications.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 2
  },
  {
    "file": "server/passwords.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "server/permissions.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/pg.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 19,
    "functions": 11
  },
  {
    "file": "server/profiles.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 6
  },
  {
    "file": "server/routes/admin.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/overview"
      },
      {
        "method": "GET",
        "path": "/activities"
      },
      {
        "method": "GET",
        "path": "/content"
      },
      {
        "method": "POST",
        "path": "/content"
      },
      {
        "method": "PUT",
        "path": "/content/:id"
      },
      {
        "method": "DELETE",
        "path": "/content/:id"
      },
      {
        "method": "GET",
        "path": "/categories"
      },
      {
        "method": "POST",
        "path": "/categories"
      },
      {
        "method": "PUT",
        "path": "/categories/:id"
      },
      {
        "method": "DELETE",
        "path": "/categories/:id"
      },
      {
        "method": "GET",
        "path": "/gallery"
      },
      {
        "method": "POST",
        "path": "/gallery"
      },
      {
        "method": "PUT",
        "path": "/gallery/:id"
      },
      {
        "method": "DELETE",
        "path": "/gallery/:id"
      },
      {
        "method": "GET",
        "path": "/files"
      },
      {
        "method": "POST",
        "path": "/files"
      },
      {
        "method": "GET",
        "path": "/files/:id/download"
      },
      {
        "method": "PUT",
        "path": "/files/:id"
      },
      {
        "method": "DELETE",
        "path": "/files/:id"
      },
      {
        "method": "GET",
        "path": "/users"
      },
      {
        "method": "POST",
        "path": "/users"
      },
      {
        "method": "PUT",
        "path": "/users/:id"
      },
      {
        "method": "POST",
        "path": "/users/:id/reset-password"
      },
      {
        "method": "DELETE",
        "path": "/users/:id"
      },
      {
        "method": "GET",
        "path": "/settings"
      },
      {
        "method": "PUT",
        "path": "/settings/:key"
      }
    ],
    "authChecks": 47,
    "sqlCalls": 33,
    "functions": 3
  },
  {
    "file": "server/routes/analytics.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/"
      },
      {
        "method": "GET",
        "path": "/activity"
      },
      {
        "method": "GET",
        "path": "/assessment/:id"
      },
      {
        "method": "GET",
        "path": "/student/:id"
      },
      {
        "method": "GET",
        "path": "/report/:type/:format"
      }
    ],
    "authChecks": 2,
    "sqlCalls": 9,
    "functions": 1
  },
  {
    "file": "server/routes/assessments.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/admin/banks"
      },
      {
        "method": "POST",
        "path": "/admin/banks"
      },
      {
        "method": "PUT",
        "path": "/admin/banks/:bankId"
      },
      {
        "method": "GET",
        "path": "/admin/banks/:bankId/questions"
      },
      {
        "method": "GET",
        "path": "/admin/banks/:bankId/approved-questions"
      },
      {
        "method": "POST",
        "path": "/admin/banks/:bankId/questions"
      },
      {
        "method": "PUT",
        "path": "/admin/banks/:bankId/questions/:questionId"
      },
      {
        "method": "DELETE",
        "path": "/admin/banks/:bankId/questions/:questionId"
      },
      {
        "method": "POST",
        "path": "/admin/questions/review-bulk"
      },
      {
        "method": "POST",
        "path": "/admin/banks/:bankId/questions/:questionId/review"
      },
      {
        "method": "POST",
        "path": "/admin/banks/:bankId/questions/:questionId/restore"
      },
      {
        "method": "GET",
        "path": "/admin/banks/:bankId/questions/:questionId/history"
      },
      {
        "method": "POST",
        "path": "/admin/banks/:bankId/import-preview"
      },
      {
        "method": "POST",
        "path": "/admin/banks/:bankId/import"
      },
      {
        "method": "GET",
        "path": "/admin/banks/:bankId/csv-template"
      },
      {
        "method": "GET",
        "path": "/admin/excel-template"
      },
      {
        "method": "GET",
        "path": "/admin/assignment-options"
      },
      {
        "method": "POST",
        "path": "/admin/assignment-options/resolve"
      },
      {
        "method": "POST",
        "path": "/admin/assignment-options/import"
      },
      {
        "method": "POST",
        "path": "/admin/student-groups"
      },
      {
        "method": "GET",
        "path": "/admin/:id/assigned-students"
      },
      {
        "method": "GET",
        "path": "/admin/review"
      },
      {
        "method": "GET",
        "path": "/admin/review/export"
      },
      {
        "method": "GET",
        "path": "/admin/review/student/:studentId"
      },
      {
        "method": "GET",
        "path": "/admin"
      },
      {
        "method": "GET",
        "path": "/admin/:id"
      },
      {
        "method": "POST",
        "path": "/admin"
      },
      {
        "method": "PUT",
        "path": "/admin/:id"
      },
      {
        "method": "POST",
        "path": "/admin/preview"
      },
      {
        "method": "POST",
        "path": "/admin/:id/publish"
      },
      {
        "method": "POST",
        "path": "/admin/:id/duplicate"
      },
      {
        "method": "POST",
        "path": "/admin/:id/unpublish"
      },
      {
        "method": "DELETE",
        "path": "/admin/:id"
      },
      {
        "method": "POST",
        "path": "/admin/:id/close"
      },
      {
        "method": "POST",
        "path": "/admin/:id/open"
      },
      {
        "method": "POST",
        "path": "/admin/:id/cancel"
      },
      {
        "method": "POST",
        "path": "/admin/:id/archive"
      },
      {
        "method": "GET",
        "path": "/admin/:id/attempts"
      },
      {
        "method": "GET",
        "path": "/admin/attempts/:attemptId"
      },
      {
        "method": "GET",
        "path": "/admin/attempts/:attemptId/export"
      },
      {
        "method": "PUT",
        "path": "/admin/attempts/:attemptId/evaluation"
      },
      {
        "method": "POST",
        "path": "/admin/:id/release-results"
      },
      {
        "method": "POST",
        "path": "/admin/:id/republish-results"
      },
      {
        "method": "GET",
        "path": "/student"
      },
      {
        "method": "GET",
        "path": "/student/:id/instructions"
      },
      {
        "method": "POST",
        "path": "/student/:id/start"
      },
      {
        "method": "GET",
        "path": "/student/attempts/:attemptId/status"
      },
      {
        "method": "GET",
        "path": "/student/attempts/:attemptId/results"
      },
      {
        "method": "GET",
        "path": "/student/attempts/:attemptId"
      },
      {
        "method": "PUT",
        "path": "/student/attempts/:attemptId/answers/:questionId"
      },
      {
        "method": "POST",
        "path": "/student/attempts/:attemptId/advance"
      },
      {
        "method": "POST",
        "path": "/student/attempts/:attemptId/submit"
      },
      {
        "method": "GET",
        "path": "/student/:id/history"
      }
    ],
    "authChecks": 53,
    "sqlCalls": 242,
    "functions": 35
  },
  {
    "file": "server/routes/auth.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/csrf"
      },
      {
        "method": "POST",
        "path": "/login"
      },
      {
        "method": "POST",
        "path": "/admin/login"
      },
      {
        "method": "GET",
        "path": "/me"
      },
      {
        "method": "POST",
        "path": "/logout"
      },
      {
        "method": "POST",
        "path": "/change-password"
      }
    ],
    "authChecks": 7,
    "sqlCalls": 5,
    "functions": 2
  },
  {
    "file": "server/routes/community-moderation.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/reports"
      },
      {
        "method": "GET",
        "path": "/posts"
      },
      {
        "method": "GET",
        "path": "/posts/:id"
      },
      {
        "method": "GET",
        "path": "/comments"
      },
      {
        "method": "POST",
        "path": "/reports/:id/resolve"
      },
      {
        "method": "POST",
        "path": "/"
      },
      {
        "method": "PUT",
        "path": "/posts/:id/pin"
      },
      {
        "method": "DELETE",
        "path": "/posts/:id/pin"
      }
    ],
    "authChecks": 19,
    "sqlCalls": 20,
    "functions": 0
  },
  {
    "file": "server/routes/community.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/posts"
      },
      {
        "method": "POST",
        "path": "/posts"
      },
      {
        "method": "GET",
        "path": "/posts/:id"
      },
      {
        "method": "DELETE",
        "path": "/posts/:id"
      },
      {
        "method": "GET",
        "path": "/posts/:id/comments"
      },
      {
        "method": "POST",
        "path": "/posts/:id/comments"
      },
      {
        "method": "DELETE",
        "path": "/comments/:id"
      },
      {
        "method": "PUT",
        "path": "/"
      },
      {
        "method": "POST",
        "path": "/reports"
      }
    ],
    "authChecks": 48,
    "sqlCalls": 15,
    "functions": 0
  },
  {
    "file": "server/routes/files.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/files/:year/:category/:filename"
      },
      {
        "method": "GET",
        "path": "/media/:mediaId/:variant"
      }
    ],
    "authChecks": 2,
    "sqlCalls": 2,
    "functions": 0
  },
  {
    "file": "server/routes/members.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/media/:id"
      },
      {
        "method": "GET",
        "path": "/"
      },
      {
        "method": "GET",
        "path": "/:id"
      }
    ],
    "authChecks": 2,
    "sqlCalls": 9,
    "functions": 0
  },
  {
    "file": "server/routes/notifications.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/unread"
      },
      {
        "method": "GET",
        "path": "/"
      },
      {
        "method": "POST",
        "path": "/read-all"
      },
      {
        "method": "POST",
        "path": "/:id/read"
      },
      {
        "method": "POST",
        "path": "/broadcast"
      }
    ],
    "authChecks": 7,
    "sqlCalls": 7,
    "functions": 0
  },
  {
    "file": "server/routes/public.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/content"
      },
      {
        "method": "GET",
        "path": "/gallery"
      },
      {
        "method": "GET",
        "path": "/settings"
      },
      {
        "method": "GET",
        "path": "/media/:name"
      },
      {
        "method": "GET",
        "path": "/files/:id"
      }
    ],
    "authChecks": 0,
    "sqlCalls": 9,
    "functions": 0
  },
  {
    "file": "server/routes/students.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/me/profile"
      },
      {
        "method": "POST",
        "path": "/me/profile-photo"
      },
      {
        "method": "DELETE",
        "path": "/me/profile-photo"
      }
    ],
    "authChecks": 17,
    "sqlCalls": 7,
    "functions": 0
  },
  {
    "file": "server/scripts/backup-database.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/scripts/backup-restore-pg.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 4
  },
  {
    "file": "server/scripts/check-news-feeds.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/scripts/collect-news.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/scripts/migrate-sqlite-to-pg.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 1
  },
  {
    "file": "server/scripts/migrate.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/scripts/phase2-preview.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 14,
    "functions": 1
  },
  {
    "file": "server/scripts/portable-demo.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 1
  },
  {
    "file": "server/scripts/qa-browser-smoke.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "server/scripts/render-preflight.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 3
  },
  {
    "file": "server/scripts/run-browser-acceptance.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 0
  },
  {
    "file": "server/scripts/run-isolated-suite.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "server/scripts/setup-demo.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/scripts/verify-assessments-ui.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 6,
    "functions": 2
  },
  {
    "file": "server/scripts/verify-demo-signins.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "server/scripts/verify-live-e2e.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 1
  },
  {
    "file": "server/scripts/verify-persistence.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 1
  },
  {
    "file": "server/scripts/verify-pg-live.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 1
  },
  {
    "file": "server/seed.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 4
  },
  {
    "file": "server/storage.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 14
  },
  {
    "file": "server/student-import.js",
    "endpoints": [
      {
        "method": "GET",
        "path": "/students/import-template"
      },
      {
        "method": "POST",
        "path": "/students/import/:mode"
      }
    ],
    "authChecks": 1,
    "sqlCalls": 2,
    "functions": 2
  },
  {
    "file": "server/validation.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "shared/news.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "shared/permissions.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "src/App.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 4
  },
  {
    "file": "src/components/AssessmentStudentSelector.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 4
  },
  {
    "file": "src/components/CommunityComments.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 4,
    "functions": 7
  },
  {
    "file": "src/components/CommunityComponents.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 14
  },
  {
    "file": "src/components/CustomCursor.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/DashboardSheet.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/components/DashboardShell.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "src/components/Footer.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/HeroIntro.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/InnovationCampus.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/InnovationPortal.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 1
  },
  {
    "file": "src/components/Modal.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/Navbar.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "src/components/NeuralCanvas.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 8,
    "functions": 4
  },
  {
    "file": "src/components/PortalAuth.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/components/Preloader.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/ProtectedRoute.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/ScrollVideoStory.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/components/SiteAnnouncement.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/components/StudentBulkUpload.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 3
  },
  {
    "file": "src/components/TerminalPreview.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 2
  },
  {
    "file": "src/components/useHeroEntrance.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/concept/InnerCommon.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "src/context/AuthContext.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "src/context/ThemeContext.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/data/achievementsData.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/data/chatData.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 1
  },
  {
    "file": "src/data/eventsData.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/data/galleryData.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/data/projectsData.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/data/statsData.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/lib/analytics-access.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/lib/api.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 3
  },
  {
    "file": "src/lib/auth-routing.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/lib/community.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/lib/member-directory.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/lib/student-assessments.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 4
  },
  {
    "file": "src/lib/useClubKnowledge.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/lib/useCms.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 2
  },
  {
    "file": "src/lib/useNews.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/lib/useNotifications.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/lib/useStudentAssessments.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/main.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "src/pages/AboutPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/pages/AdminAnalyticsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 29,
    "functions": 17
  },
  {
    "file": "src/pages/AdminAssessmentReviewPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 11,
    "functions": 19
  },
  {
    "file": "src/pages/AdminAssessmentsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 28
  },
  {
    "file": "src/pages/AdminDashboardPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 1
  },
  {
    "file": "src/pages/AdminModerationPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 6
  },
  {
    "file": "src/pages/AdminNewsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 9,
    "functions": 6
  },
  {
    "file": "src/pages/AdminStudentsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 11
  },
  {
    "file": "src/pages/ChangePasswordPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "src/pages/ChatPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 1
  },
  {
    "file": "src/pages/CommunityPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 9,
    "functions": 4
  },
  {
    "file": "src/pages/CommunityPostPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 2
  },
  {
    "file": "src/pages/ForgotPasswordPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/pages/GalleryPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 2
  },
  {
    "file": "src/pages/HomePage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/pages/LoginPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/pages/MemberDirectoryPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 3
  },
  {
    "file": "src/pages/MemberProfilePage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 2
  },
  {
    "file": "src/pages/NewsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 4
  },
  {
    "file": "src/pages/NotificationsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 4,
    "functions": 5
  },
  {
    "file": "src/pages/StudentAchievementsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/pages/StudentAssessmentAttemptPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 5
  },
  {
    "file": "src/pages/StudentAssessmentDetailsPages.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 7
  },
  {
    "file": "src/pages/StudentAssessmentsPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 4,
    "functions": 2
  },
  {
    "file": "src/pages/StudentDashboardPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 5
  },
  {
    "file": "src/pages/StudentGalleryPage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "src/pages/StudentProfilePage.jsx",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 8
  },
  {
    "file": "test/analytics.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 32,
    "functions": 1
  },
  {
    "file": "test/assessment-sidebar-visibility.test.js",
    "endpoints": [],
    "authChecks": 1,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/assessment-workflow.playwright.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 0
  },
  {
    "file": "test/assessments.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 2
  },
  {
    "file": "test/auth-routing.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/auth-security.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 1
  },
  {
    "file": "test/chat-assistant.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/community-migration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 22,
    "functions": 0
  },
  {
    "file": "test/community.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 14,
    "functions": 0
  },
  {
    "file": "test/dashboard-design.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 3
  },
  {
    "file": "test/demo-security.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 1
  },
  {
    "file": "test/development-config.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 1
  },
  {
    "file": "test/homepage-videos.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/member-directory.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/member-platform.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 9,
    "functions": 0
  },
  {
    "file": "test/migrations.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 20,
    "functions": 0
  },
  {
    "file": "test/news-backup.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 8,
    "functions": 0
  },
  {
    "file": "test/news-sources.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 4,
    "functions": 0
  },
  {
    "file": "test/news-sources.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 11,
    "functions": 0
  },
  {
    "file": "test/news.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 2
  },
  {
    "file": "test/news.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 19,
    "functions": 0
  },
  {
    "file": "test/notifications.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 0
  },
  {
    "file": "test/panda-chat-launcher.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/passwords.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/permissions.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 1,
    "functions": 0
  },
  {
    "file": "test/pg-backup-restore.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 0
  },
  {
    "file": "test/pg-data-migration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 30,
    "functions": 0
  },
  {
    "file": "test/pg-migration-readiness.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 7,
    "functions": 0
  },
  {
    "file": "test/pg-schema-verify.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 12,
    "functions": 0
  },
  {
    "file": "test/portable-demo.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/public-auth-navigation.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "test/seed-security.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 0
  },
  {
    "file": "test/student-assessment-upgrade.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 35,
    "functions": 2
  },
  {
    "file": "test/student-import.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 5,
    "functions": 1
  },
  {
    "file": "test/student-notification-navigation.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 2,
    "functions": 0
  },
  {
    "file": "test/unified-login.integration.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 3,
    "functions": 0
  },
  {
    "file": "ui.test.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  },
  {
    "file": "vite.config.js",
    "endpoints": [],
    "authChecks": 0,
    "sqlCalls": 0,
    "functions": 0
  }
]