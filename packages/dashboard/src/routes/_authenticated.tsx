import {
  createFileRoute,
  Link,
  Outlet,
  redirect,
  useNavigate,
} from '@tanstack/react-router';
import { SapStatusIndicator } from '../features/sap/components/SapStatusIndicator';
import { useAppAuth } from '../lib/auth';
import type { RouterContext } from '../lib/router-context';

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '';

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: ({ context, location }) => {
    const { auth } = context as RouterContext;
    if (!auth.isAuthenticated) {
      throw redirect({
        to: '/login',
        search: { redirect: location.pathname },
      });
    }
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const auth = useAppAuth();
  const navigate = useNavigate();

  function handleLogout() {
    auth.logout();
    navigate({ to: '/login', search: { redirect: undefined } });
  }

  return (
    <>
      <nav className="border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-7xl px-4">
          <div className="flex h-14 items-center gap-6">
            <span className="text-lg font-semibold text-gray-900">SAP AI - POC</span>
            <Link
              to="/"
              className="text-sm text-gray-600 hover:text-gray-900 [&.active]:font-medium [&.active]:text-blue-600"
            >
              Dashboard
            </Link>
            <Link
              to="/agent"
              className="text-sm text-gray-600 hover:text-gray-900 [&.active]:font-medium [&.active]:text-blue-600"
            >
              Pipeline Runs
            </Link>
            <Link
              to="/agent/intents"
              className="text-sm text-gray-600 hover:text-gray-900 [&.active]:font-medium [&.active]:text-blue-600"
            >
              Actions
            </Link>
            <Link
              to="/agent/history"
              search={{ runId: undefined }}
              className="text-sm text-gray-600 hover:text-gray-900 [&.active]:font-medium [&.active]:text-blue-600"
            >
              Audit Log
            </Link>
            <div className="ml-auto flex items-center gap-4">
              <SapStatusIndicator />
              <a
                href={`${apiBaseUrl}/docs`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-gray-900"
              >
                API Docs
                <svg
                  className="h-3.5 w-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={1.5}
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25"
                  />
                </svg>
              </a>
              <button
                onClick={handleLogout}
                className="text-sm text-gray-500 hover:text-gray-700"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </nav>
      <main>
        <Outlet />
      </main>
    </>
  );
}
