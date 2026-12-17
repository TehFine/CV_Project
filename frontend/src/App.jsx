import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import LoadBoundary from "./components/LoadBoundary";
import { lazy, Suspense, useEffect } from "react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import Header from "./components/layout/Header";
import Footer from "./components/layout/Footer";
import Spinner from "@/components/ui/Spinner";

const EmployerLayout = lazy(() => import("./components/layout/EmployerLayout"));
const AdminLayout = lazy(() => import("./components/layout/AdminLayout"));

// ── Ứng viên (Job Seeker) ────────────────────────────────────────────────────
const HomePage = lazy(() => import("./pages/Home/HomePage"));
const LoginPage = lazy(() => import("./pages/JobSeeker/LoginPage"));
const RegisterPage = lazy(() => import("./pages/JobSeeker/RegisterPage"));
const JobsPage = lazy(() => import("./pages/JobSeeker/JobsPage"));
const JobDetailPage = lazy(() => import("./pages/JobSeeker/JobDetailPage"));
const ProfilePage = lazy(() => import("./pages/JobSeeker/ProfilePage"));
const CVUploadPage = lazy(() => import("./pages/CV_AIScore/CVUploadPage"));
const CVBuilderPage = lazy(() => import("./pages/CVBuilder/CVBuilderPage"));
const ForgotPasswordPage = lazy(() => import("./pages/JobSeeker/ForgotPasswordPage"));
const ResetPasswordPage = lazy(() => import("./pages/JobSeeker/ResetPasswordPage"));

// ── Nhà tuyển dụng (Employer) ─────────────────────────────────────────────────
const EmployerHomePage = lazy(() => import("./pages/Employer/EmployerHomePage"));
const EmployerLoginPage = lazy(() => import("./pages/Employer/EmployerLoginPage"));
const EmployerRegisterPage = lazy(() => import("./pages/Employer/EmployerRegisterPage"));
const EmployerProfilePage = lazy(() => import("./pages/Employer/EmployerProfilePage"));
const EmployerDashboard = lazy(() => import("./pages/Employer/EmployerDashboard"));
const EmployerJobsPage = lazy(() => import("./pages/Employer/EmployerJobsPage"));
const EmployerJobFormPage = lazy(() => import("./pages/Employer/EmployerJobFormPage"));
const EmployerApplicantsPage = lazy(() => import("./pages/Employer/EmployerApplicantsPage"));
const CandidateProfilePage = lazy(() => import("./pages/Employer/CandidateProfilePage"));

// ── Quản trị viên (Admin) ─────────────────────────────────────────────────────
const AdminLoginPage = lazy(() => import("./pages/Admin/LoginPage"));
const AdminDashboard = lazy(() => import("./pages/Admin/DashboardPage"));
const AdminUsersPage = lazy(() => import("./pages/Admin/UsersPage"));
const AdminJobsPage = lazy(() => import("./pages/Admin/JobsPage"));
const AdminJobDetailsPage = lazy(() => import("./pages/Admin/AdminJobDetailsPage"));
const AdminCVScoresPage = lazy(() => import("./pages/Admin/AdminCVScoresPage"));
const AdminNotificationsPage = lazy(() => import("./pages/Admin/AdminNotificationsPage"));
const AdminReportsPage = lazy(() => import("./pages/Admin/AdminReportsPage"));
const AdminSettingsPage = lazy(() => import("./pages/Admin/AdminSettingsPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

// ── Protected Route ───────────────────────────────────────────────────────────
function ProtectedRoute({ children, requireRole }) {
  const { isAuthenticated, isEmployer, isAdmin, loading } = useAuth();

  if (loading) return <Spinner fullPage />;

  // ❌ Chưa đăng nhập
  if (!isAuthenticated) {
    if (requireRole === "admin") return <Navigate to="/admin/login" replace />;
    return (
      <Navigate
        to={requireRole === "employer" ? "/employer/login" : "/login"}
        replace
      />
    );
  }

  // ❌ Nếu yêu cầu Admin nhưng không phải Admin → ẩn trang, hiển thị 404
  if (requireRole === "admin" && !isAdmin) {
    return <Navigate to="/404" replace />;
  }

  // ❌ Nếu là Admin nhưng cố truy cập trang của Candidate/Employer
  if (isAdmin && requireRole !== "admin") {
    return <Navigate to="/admin" replace />;
  }

  // ❌ Nếu yêu cầu Employer nhưng là Candidate
  if (requireRole === "employer" && !isEmployer) {
    return <Navigate to="/" replace />;
  }

  // ❌ Nếu yêu cầu Candidate nhưng là Employer
  if (requireRole === "candidate" && isEmployer) {
    return <Navigate to="/employer/dashboard" replace />;
  }

  return children;
}

// ── Guest Route (Chỉ cho phép khi chưa đăng nhập) ─────────────────────────────
function GuestRoute({ children }) {
  const { isAuthenticated, isEmployer, isAdmin, loading } = useAuth();

  if (loading) return <Spinner fullPage />;

  if (isAuthenticated) {
    if (isAdmin) return <Navigate to="/admin" replace />;
    if (isEmployer) return <Navigate to="/employer/dashboard" replace />;
    return <Navigate to="/" replace />;
  }

  return children;
}

// ── Layout ứng viên — dùng Header/Footer cũ ──────────────────────────────────
function SeekerLayout({ children }) {
  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ fontFamily: "'Be Vietnam Pro', sans-serif" }}
    >
      <Header />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}

function HomeRoute() {
  const { isEmployer, isAdmin, loading } = useAuth();
  if (loading) return <Spinner fullPage />;
  if (isAdmin) return <Navigate to="/admin" replace />;
  if (isEmployer) return <Navigate to="/employer/dashboard" replace />;
  return (
    <SeekerLayout>
      <HomePage />
    </SeekerLayout>
  );
}

function EmployerHomeRoute() {
  const { isEmployer, isAdmin, loading } = useAuth();
  if (loading) return <Spinner fullPage />;
  if (isAdmin) return <Navigate to="/admin" replace />;
  if (isEmployer) return <Navigate to="/employer/dashboard" replace />;
  return (
    <EmployerLayout>
      <EmployerHomePage />
    </EmployerLayout>
  );
}

// ── App ───────────────────────────────────────────────────────────────────────
function EmployerLoginRoute() {
  return (
    <GuestRoute>
      <EmployerLayout>
        <EmployerLoginPage />
      </EmployerLayout>
    </GuestRoute>
  );
}

function EmployerRegisterRoute() {
  const { isAuthenticated, isEmployer, isAdmin, loading, user, logout } = useAuth();

  useEffect(() => {
    // Chỉ thực hiện logout cho candidate muốn đăng ký employer
    // KHÔNG logout admin
    if (!loading && isAuthenticated && !isEmployer && !isAdmin) {
      sessionStorage.setItem('employer_register_prefill', JSON.stringify({
        name: user?.name || '',
        email: user?.email || '',
        phone: user?.phone || '',
      }));
      logout();
    }
  }, [isAuthenticated, isEmployer, isAdmin, loading, user, logout]);

  if (loading) return <Spinner fullPage />;

  // Admin -> về admin portal
  if (isAdmin) return <Navigate to="/admin" replace />;

  // Employer -> về dashboard
  if (isAuthenticated && isEmployer) {
    return <Navigate to="/employer/dashboard" replace />;
  }

  // Nếu là candidate đang trong quá trình logout
  if (isAuthenticated && !isEmployer) return <Spinner fullPage />;

  return (
    <EmployerLayout>
      <EmployerRegisterPage />
    </EmployerLayout>
  );
}

function AppRoutes() {
  return (
    <LoadBoundary>
      <Suspense fallback={<Spinner fullPage />}>
        <Routes>
          {/* ── Ứng viên — SeekerLayout ── */}
          <Route path="/" element={<HomeRoute />} />
          <Route
            path="/login"
            element={
              <GuestRoute>
                <SeekerLayout>
                  <LoginPage />
                </SeekerLayout>
              </GuestRoute>
            }
          />
          <Route
            path="/register"
            element={
              <GuestRoute>
                <SeekerLayout>
                  <RegisterPage />
                </SeekerLayout>
              </GuestRoute>
            }
          />
          <Route
            path="/jobs"
            element={
              <SeekerLayout>
                <JobsPage />
              </SeekerLayout>
            }
          />
          <Route
            path="/jobs/:id"
            element={
              <SeekerLayout>
                <JobDetailPage />
              </SeekerLayout>
            }
          />
          <Route
            path="/cv-upload"
            element={
              <SeekerLayout>
                <ProtectedRoute requireRole="candidate">
                  <CVUploadPage />
                </ProtectedRoute>
              </SeekerLayout>
            }
          />
          <Route
            path="/cv-builder"
            element={
              <SeekerLayout>
                <ProtectedRoute requireRole="candidate">
                  <CVBuilderPage />
                </ProtectedRoute>
              </SeekerLayout>
            }
          />
          <Route
            path="/cv-builder/:id"
            element={
              <SeekerLayout>
                <ProtectedRoute requireRole="candidate">
                  <CVBuilderPage />
                </ProtectedRoute>
              </SeekerLayout>
            }
          />
          <Route
            path="/profile"
            element={
              <SeekerLayout>
                <ProtectedRoute requireRole="candidate">
                  <ProfilePage />
                </ProtectedRoute>
              </SeekerLayout>
            }
          />

          <Route
            path="/forgot-password"
            element={
              <GuestRoute>
                <SeekerLayout>
                  <ForgotPasswordPage />
                </SeekerLayout>
              </GuestRoute>
            }
          />
          <Route
            path="/reset-password"
            element={
              <GuestRoute>
                <SeekerLayout>
                  <ResetPasswordPage />
                </SeekerLayout>
              </GuestRoute>
            }
          />

          {/* ── Nhà tuyển dụng — auth pages ── */}
          <Route path="/employer/login" element={<EmployerLoginRoute />} />
          <Route path="/employer/register" element={<EmployerRegisterRoute />} />

          {/* ── Nhà tuyển dụng — EmployerLayout (header riêng) ── */}
          <Route
            path="/employer"
            element={<EmployerHomeRoute />}
          />
          <Route
            path="/employer/dashboard"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <EmployerDashboard />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />
          <Route
            path="/employer/jobs"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <EmployerJobsPage />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />
          <Route
            path="/employer/profile"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <EmployerProfilePage />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />
          <Route
            path="/employer/jobs/new"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <EmployerJobFormPage />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />
          <Route
            path="/employer/jobs/:id/edit"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <EmployerJobFormPage />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />
          <Route
            path="/employer/jobs/:id/applicants"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <EmployerApplicantsPage />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />
          <Route
            path="/candidates/:id"
            element={
              <EmployerLayout>
                <ProtectedRoute requireRole="employer">
                  <CandidateProfilePage />
                </ProtectedRoute>
              </EmployerLayout>
            }
          />

          {/* ── Quản trị viên (Admin) ── */}
          <Route
            path="/admin/login"
            element={
              <GuestRoute>
                <AdminLoginPage />
              </GuestRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute requireRole="admin">
                <AdminLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<AdminDashboard />} />
            <Route path="users" element={<AdminUsersPage />} />
            <Route path="jobs" element={<AdminJobsPage />} />
            <Route path="jobs/:id" element={<AdminJobDetailsPage />} />
            <Route path="cv-scores" element={<AdminCVScoresPage />} />
            <Route path="notifications" element={<AdminNotificationsPage />} />
            <Route path="reports" element={<AdminReportsPage />} />
            <Route path="settings" element={<AdminSettingsPage />} />
          </Route>

          {/* ── 404 & Fallback ── */}
          <Route path="/404" element={<NotFoundPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </LoadBoundary>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Router>
        <AppRoutes />
      </Router>
    </AuthProvider>
  );
}
