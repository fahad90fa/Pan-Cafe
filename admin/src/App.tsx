import { Suspense, lazy, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import { useAuth } from './store/auth';

const FloorMap = lazy(() => import('./pages/FloorMap'));
const Monitoring = lazy(() => import('./pages/Monitoring'));
const Sessions = lazy(() => import('./pages/Sessions'));
const Members = lazy(() => import('./pages/Members'));
const Pos = lazy(() => import('./pages/Pos'));
const Tariffs = lazy(() => import('./pages/Tariffs'));
const Reports = lazy(() => import('./pages/Reports'));
const Shifts = lazy(() => import('./pages/Shifts'));
const Staff = lazy(() => import('./pages/Staff'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const Audit = lazy(() => import('./pages/Audit'));

function Splash() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner className="h-7 w-7" />
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { staff, ready } = useAuth();
  if (!ready) return <Splash />;
  if (!staff) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { staff } = useAuth();
  if (staff?.role !== 'ADMIN') return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  const { bootstrap, ready } = useAuth();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  if (!ready) return <Splash />;

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route
            index
            element={
              <Suspense fallback={<Splash />}>
                <FloorMap />
              </Suspense>
            }
          />
          <Route
            path="monitoring"
            element={
              <Suspense fallback={<Splash />}>
                <Monitoring />
              </Suspense>
            }
          />
          <Route
            path="sessions"
            element={
              <Suspense fallback={<Splash />}>
                <Sessions />
              </Suspense>
            }
          />
          <Route
            path="members"
            element={
              <Suspense fallback={<Splash />}>
                <Members />
              </Suspense>
            }
          />
          <Route
            path="pos"
            element={
              <Suspense fallback={<Splash />}>
                <Pos />
              </Suspense>
            }
          />
          <Route
            path="shifts"
            element={
              <Suspense fallback={<Splash />}>
                <Shifts />
              </Suspense>
            }
          />
          <Route
            path="tariffs"
            element={
              <RequireAdmin>
                <Suspense fallback={<Splash />}>
                  <Tariffs />
                </Suspense>
              </RequireAdmin>
            }
          />
          <Route
            path="reports"
            element={
              <RequireAdmin>
                <Suspense fallback={<Splash />}>
                  <Reports />
                </Suspense>
              </RequireAdmin>
            }
          />
          <Route
            path="staff"
            element={
              <RequireAdmin>
                <Suspense fallback={<Splash />}>
                  <Staff />
                </Suspense>
              </RequireAdmin>
            }
          />
          <Route
            path="audit"
            element={
              <RequireAdmin>
                <Suspense fallback={<Splash />}>
                  <Audit />
                </Suspense>
              </RequireAdmin>
            }
          />
          <Route
            path="settings"
            element={
              <RequireAdmin>
                <Suspense fallback={<Splash />}>
                  <SettingsPage />
                </Suspense>
              </RequireAdmin>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
