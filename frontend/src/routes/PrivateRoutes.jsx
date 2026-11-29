import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/authContext.js';
import { useUser } from '../context/userContext.js';

const PrivateRoute = ({ children }) => {
  const { accessToken, loading } = useAuth();
  const { user } = useUser();

  if (loading) return <div className="p-6 text-center">Checking authentication...</div>;

  if (!accessToken) return <Navigate to="/" />;

  /**
   * A platform administrator without a tenant workspace is routed to the
   * console. Administrators that also belong to a team keep the normal
   * workspace and can open the console from the account menu.
   */
  if (user?.isPlatformAdmin && !user?.businessId) return <Navigate to="/platform" replace />;

  return children;
};

export default PrivateRoute;
