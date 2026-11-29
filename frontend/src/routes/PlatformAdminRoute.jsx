import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/authContext.js';
import { useUser } from '../context/userContext.js';

/**
 * The platform console is a cross-tenant surface. It is intentionally
 * separate from the tenant `AdminRoute`: a tenant admin is not a platform
 * administrator.
 */
const PlatformAdminRoute = ({ children }) => {
  const { accessToken, loading } = useAuth();
  const { user } = useUser();

  if (loading) {
    return <div className="p-6 text-center">Checking authentication...</div>;
  }

  if (!accessToken) {
    return <Navigate to="/login" replace />;
  }

  if (!user?.isPlatformAdmin) {
    return <Navigate to="/home" replace />;
  }

  return children;
};

export default PlatformAdminRoute;
