import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/authContext.js';
import { useUser } from '../context/userContext.js';

export default function AuthSuccess() {
  const { accessToken, loading } = useAuth();
  const { user } = useUser();

  if (loading) return <div className="p-6 text-center">Signing you in...</div>;
  if (!accessToken) return <Navigate to="/login?error=session_failed" replace />;

  return <Navigate to={user?.isPlatformAdmin ? '/platform' : '/home'} replace />;
}
